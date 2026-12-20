import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Subscription } from 'rxjs';
import modeConfig, { ModeConfig } from '../config/mode.config';
import {
  KlineEvent,
  buildKlineStreamName,
  pairToWsSymbol,
} from '../data-provider/data-provider.types';
import { BinanceWsService } from '../data-provider/binance-ws.service';
import { MarketDataService } from '../data-provider/market-data.service';
import { RuleService } from '../rule/rule.service';
import { EventService } from '../event/event.service';
import { MaWatcherRepository } from './ma-watcher.repository';
import { crossSide, evaluateMa } from './ma-watcher-logic';
import {
  DEFAULT_MA_PERIODS,
  DEFAULT_MA_TIMEFRAMES,
  MA_SUPPORTED_TIMEFRAMES,
  MaCrossSignal,
  MaCrossType,
  MaTimeframeState,
  MaWatcherConfig,
  MaWatcherSnapshot,
} from './ma-watcher.types';

const MA_WATCHER_PATCHABLE_FIELDS = [
  'enabled',
  'periods',
  'timeframes',
  'actionTimeframe',
  'buyRuleUid',
  'strongBuyRuleUid',
  'sellRuleUid',
] as const;

/**
 * MaWatcherEngineService — triple-MA cross monitor bridging into the
 * existing rule engine (see ma-watcher.types.ts for the semantics).
 *
 * Owns its own Binance WS connection and candle buffers (module-scoped
 * BinanceWsService/MarketDataService), same isolation pattern as the
 * strategy engine: neither the rule engine nor the strategy engine can
 * tear down this watcher's streams.
 *
 * MA state is recomputed on closed candles only; crossings activate the
 * linked one-shot rules exclusively on the configured action timeframe.
 */
@Injectable()
export class MaWatcherEngineService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MaWatcherEngineService.name);
  private readonly SIGNAL_HISTORY = 30;
  private readonly MAX_SEED_CANDLES = 490;

  /** configs keyed by pair */
  private watchers = new Map<string, MaWatcherConfig>();
  /** enabled configs keyed by wsSymbol */
  private byWsSymbol = new Map<string, MaWatcherConfig>();
  /** per-pair per-timeframe evaluated state */
  private states = new Map<string, Map<string, MaTimeframeState>>();
  private signals = new Map<string, MaCrossSignal[]>();

  private wsSub: Subscription | null = null;
  /** Serializes start() — overlapping (re)starts would race on the WS. */
  private startQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly maWatcherRepository: MaWatcherRepository,
    private readonly binanceWsService: BinanceWsService,
    private readonly marketDataService: MarketDataService,
    private readonly ruleService: RuleService,
    private readonly eventService: EventService,
    @Inject(modeConfig.KEY)
    private readonly modeConfig: ModeConfig,
  ) {}

  async onModuleInit() {
    try {
      const configs = await this.maWatcherRepository.findAll();
      for (const config of configs) {
        this.watchers.set(config.pair, config);
      }
      await this.start();
    } catch (error) {
      this.logger.error(
        `Failed to initialize MA watcher: ${error.message}`,
        error.stack,
      );
    }
  }

  onModuleDestroy() {
    this.wsSub?.unsubscribe();
  }

  // ─── public API (REST controller) ────────────────────────

  getSnapshots(): MaWatcherSnapshot[] {
    return Array.from(this.watchers.values()).map((c) => this.snapshot(c));
  }

  getSnapshotFor(pair: string): MaWatcherSnapshot | null {
    const config = this.watchers.get(pair);
    return config ? this.snapshot(config) : null;
  }

  async createWatcher(
    input: Partial<MaWatcherConfig> & { pair: string },
  ): Promise<MaWatcherSnapshot> {
    if (this.watchers.has(input.pair)) {
      throw new Error(`MA watcher for ${input.pair} already exists`);
    }
    const timeframes = input.timeframes?.length
      ? input.timeframes
      : [...DEFAULT_MA_TIMEFRAMES];
    const config: MaWatcherConfig = {
      pair: input.pair,
      enabled: input.enabled ?? false,
      periods: input.periods ?? [...DEFAULT_MA_PERIODS],
      timeframes,
      actionTimeframe: this.resolveActionTimeframe(
        input.actionTimeframe,
        timeframes,
      ),
      buyRuleUid: input.buyRuleUid ?? null,
      strongBuyRuleUid: input.strongBuyRuleUid ?? null,
      sellRuleUid: input.sellRuleUid ?? null,
    };
    this.validateConfig(config);
    await this.maWatcherRepository.save(config);
    this.watchers.set(config.pair, config);
    await this.start();
    return this.snapshot(config);
  }

  async updateWatcher(
    pair: string,
    patch: Partial<Omit<MaWatcherConfig, 'pair'>>,
  ): Promise<MaWatcherSnapshot> {
    const config = this.watchers.get(pair);
    if (!config) {
      throw new Error(`MA watcher for ${pair} not found`);
    }

    // Copy known fields only: the request body is not whitelisted upstream
    // (no global ValidationPipe), so a stray `pair` must not rekey the config.
    const next: MaWatcherConfig = { ...config };
    for (const key of MA_WATCHER_PATCHABLE_FIELDS) {
      if (patch[key] !== undefined) {
        (next as Record<string, unknown>)[key] = patch[key];
      }
    }
    next.actionTimeframe = this.resolveActionTimeframe(
      next.actionTimeframe,
      next.timeframes,
    );
    this.validateConfig(next);
    Object.assign(config, next);

    await this.maWatcherRepository.update(pair, {
      enabled: config.enabled,
      periods: config.periods,
      timeframes: config.timeframes,
      actionTimeframe: config.actionTimeframe,
      buyRuleUid: config.buyRuleUid,
      strongBuyRuleUid: config.strongBuyRuleUid,
      sellRuleUid: config.sellRuleUid,
    });
    await this.start();
    return this.snapshot(config);
  }

  async deleteWatcher(pair: string): Promise<void> {
    await this.maWatcherRepository.delete(pair);
    this.watchers.delete(pair);
    this.states.delete(pair);
    this.signals.delete(pair);
    await this.start();
  }

  /** The action timeframe must be one of the configured timeframes. */
  private resolveActionTimeframe(
    requested: string | undefined,
    timeframes: string[],
  ): string {
    if (requested && timeframes.includes(requested)) return requested;
    return timeframes[0];
  }

  private validateConfig(config: MaWatcherConfig): void {
    const { periods, timeframes } = config;
    if (
      !Array.isArray(periods) ||
      periods.length !== 3 ||
      !periods.every((p) => Number.isInteger(p) && p >= 2) ||
      !(periods[0] < periods[1] && periods[1] < periods[2])
    ) {
      throw new Error(
        'periods must be three ascending integers >= 2, e.g. [7, 25, 99]',
      );
    }
    if (
      !Array.isArray(timeframes) ||
      timeframes.length === 0 ||
      !timeframes.every((tf) => MA_SUPPORTED_TIMEFRAMES.includes(tf))
    ) {
      throw new Error(
        `timeframes must be a non-empty subset of ${MA_SUPPORTED_TIMEFRAMES.join(', ')}`,
      );
    }
  }

  // ─── lifecycle ───────────────────────────────────────────

  /** (Re)build streams from the current config set; calls run one at a time. */
  private start(): Promise<void> {
    const run = this.startQueue.then(() => this.doStart());
    this.startQueue = run.catch(() => undefined);
    return run;
  }

  private async doStart(): Promise<void> {
    if (this.modeConfig.isIdleMode) {
      this.logger.log('Idle mode: MA watcher inactive');
      return;
    }

    this.byWsSymbol.clear();
    const enabled = Array.from(this.watchers.values()).filter((c) => c.enabled);

    for (const config of enabled) {
      this.byWsSymbol.set(pairToWsSymbol(config.pair), config);
    }

    if (enabled.length === 0) {
      this.binanceWsService.updateStreams([]);
      this.logger.log('No enabled MA watchers — engine idle');
      return;
    }

    await this.seedCandles(enabled);

    const streams: string[] = [];
    for (const config of enabled) {
      const wsSymbol = pairToWsSymbol(config.pair);
      for (const timeframe of config.timeframes) {
        streams.push(buildKlineStreamName(wsSymbol, timeframe));
      }
      // Prime states from seeded history so the UI is colored immediately
      for (const timeframe of config.timeframes) {
        this.refreshState(config, timeframe);
      }
      this.eventService.emitMaWatcherUpdate(this.snapshot(config));
    }

    if (this.wsSub) {
      this.binanceWsService.updateStreams(streams);
    } else {
      this.wsSub = this.binanceWsService.subscribe(streams).subscribe({
        next: (event) => this.onKline(event),
        error: (err) =>
          this.logger.error(`MA watcher stream error: ${err.message}`),
      });
    }

    this.logger.log(
      `MA watcher active — ${enabled.length} watchers, ${streams.length} streams`,
    );
  }

  private async seedCandles(configs: MaWatcherConfig[]): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const config of configs) {
      const wsSymbol = pairToWsSymbol(config.pair);
      const needed = Math.min(
        Math.max(...config.periods) + 30,
        this.MAX_SEED_CANDLES,
      );
      for (const timeframe of config.timeframes) {
        tasks.push(
          this.marketDataService.seedHistoricalData(
            config.pair,
            wsSymbol,
            timeframe,
            needed,
          ),
        );
      }
    }

    const results = await Promise.allSettled(tasks);
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length > 0) {
      this.logger.warn(
        `${failed.length}/${results.length} MA watcher candle seeds failed`,
      );
    }
  }

  // ─── evaluation ──────────────────────────────────────────

  private onKline(event: KlineEvent): void {
    this.marketDataService.updateCandle(
      event.wsSymbol,
      event.timeframe,
      event.candle,
    );

    const config = this.byWsSymbol.get(event.wsSymbol);
    if (!config || !config.enabled) return;
    if (!config.timeframes.includes(event.timeframe)) return;

    // MA values only change when a candle closes; ticks just refresh price.
    if (event.candle.isClosed) {
      const crosses = this.refreshState(config, event.timeframe);
      for (const cross of crosses) {
        this.handleCross(config, event.timeframe, cross).catch((err) =>
          this.logger.error(
            `MA cross handling failed for ${config.pair}: ${err.message}`,
            err.stack,
          ),
        );
      }
    }

    this.eventService.emitMaWatcherUpdate(this.snapshot(config));
  }

  /** Recompute a timeframe's MA state from closed candles; returns new crosses. */
  private refreshState(
    config: MaWatcherConfig,
    timeframe: string,
  ): MaCrossType[] {
    const wsSymbol = pairToWsSymbol(config.pair);
    const candles = this.marketDataService.getClosedCandles(
      wsSymbol,
      timeframe,
    );

    const pairStates =
      this.states.get(config.pair) ?? new Map<string, MaTimeframeState>();
    this.states.set(config.pair, pairStates);

    if (candles.length === 0) {
      pairStates.set(timeframe, {
        timeframe,
        ma: [null, null, null],
        state: 'unknown',
        lastCross: null,
      });
      return [];
    }

    const evaluation = evaluateMa(candles, config.periods);
    const previous = pairStates.get(timeframe);
    const price = candles[candles.length - 1].close;
    const timestamp = candles[candles.length - 1].timestamp;

    const lastCross =
      evaluation.crosses.length > 0
        ? {
            type: evaluation.crosses[evaluation.crosses.length - 1],
            price,
            timestamp,
          }
        : (previous?.lastCross ?? null);

    pairStates.set(timeframe, {
      timeframe,
      ma: evaluation.ma,
      state: evaluation.state,
      lastCross,
    });

    return evaluation.crosses;
  }

  // ─── cross → signal → rule activation ────────────────────

  private async handleCross(
    config: MaWatcherConfig,
    timeframe: string,
    type: MaCrossType,
  ): Promise<void> {
    const wsSymbol = pairToWsSymbol(config.pair);
    const price = this.marketDataService.getCurrentPrice(wsSymbol) ?? 0;
    const actionable = timeframe === config.actionTimeframe;
    const ruleUid = actionable ? this.ruleUidFor(config, type) : null;

    let activated = false;
    if (ruleUid) {
      try {
        await this.ruleService.updateRule(ruleUid, { active: true });
        activated = true;
        this.logger.log(
          `MA ${type} cross on ${config.pair} [${timeframe}] — activated rule ${ruleUid}`,
        );
      } catch (err) {
        this.logger.error(
          `MA ${type} cross on ${config.pair} [${timeframe}] — failed to activate rule ${ruleUid}: ${err.message}`,
        );
      }
    } else {
      this.logger.log(
        `MA ${type} cross on ${config.pair} [${timeframe}] @ ${price} (${actionable ? 'no rule linked' : 'informational timeframe'})`,
      );
    }

    const signal: MaCrossSignal = {
      pair: config.pair,
      timeframe,
      type,
      side: crossSide(type),
      price,
      actionable,
      ruleUid,
      activated,
      timestamp: Date.now(),
    };

    const list = this.signals.get(config.pair) ?? [];
    list.unshift(signal);
    if (list.length > this.SIGNAL_HISTORY) list.pop();
    this.signals.set(config.pair, list);

    this.eventService.emitMaCrossSignal(signal);
  }

  private ruleUidFor(
    config: MaWatcherConfig,
    type: MaCrossType,
  ): string | null {
    switch (type) {
      case 'bullish':
        return config.buyRuleUid;
      case 'strong':
        return config.strongBuyRuleUid;
      case 'bearish':
        return config.sellRuleUid;
    }
  }

  // ─── snapshots ───────────────────────────────────────────

  private snapshot(config: MaWatcherConfig): MaWatcherSnapshot {
    const wsSymbol = pairToWsSymbol(config.pair);
    const pairStates = this.states.get(config.pair);

    return {
      pair: config.pair,
      enabled: config.enabled,
      periods: config.periods,
      timeframes: config.timeframes,
      actionTimeframe: config.actionTimeframe,
      buyRuleUid: config.buyRuleUid,
      strongBuyRuleUid: config.strongBuyRuleUid,
      sellRuleUid: config.sellRuleUid,
      price: this.marketDataService.getCurrentPrice(wsSymbol) ?? null,
      states: config.timeframes.map(
        (timeframe) =>
          pairStates?.get(timeframe) ?? {
            timeframe,
            ma: [null, null, null],
            state: 'unknown' as const,
            lastCross: null,
          },
      ),
      signals: this.signals.get(config.pair) ?? [],
      updatedAt: Date.now(),
    };
  }
}
