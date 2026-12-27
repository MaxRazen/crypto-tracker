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
import { ExchangeService } from '../exchange/exchange.service';
import { OrderService } from '../order/order.service';
import { EventService } from '../event/event.service';
import { StrategyRepository } from './strategy.repository';
import {
  DEFAULT_STRATEGY_PARAMS,
  EntrySnapshot,
  INITIAL_STRATEGY_STATE,
  RegimeSnapshot,
  StrategyConfig,
  StrategyMode,
  StrategyParams,
  StrategySignal,
  StrategySignalType,
  StrategySnapshot,
} from './strategy.types';
import {
  ExitDecision,
  computeEntry,
  computeRegime,
  computeTrailingStop,
  decideExit,
  positionSize,
  shouldEnter,
  unrealizedR,
} from './strategy-logic';

/**
 * StrategyEngineService runs the multi-timeframe trend-pullback strategy
 * (see doc/strategy-engine.md) independently of the manual rule engine.
 *
 * It owns its own Binance WS connection and candle buffers (module-scoped
 * BinanceWsService/MarketDataService instances) so rule-engine hot reloads
 * and strategy reloads never interfere with each other.
 *
 * Per enabled pair it maintains a small state machine:
 *   flat  → (regime ok + volatility ok + EMA cross on closed candle) → long
 *   long  → stop / trailing stop / partial TP / regime exit / time stop → flat
 *
 * Modes:
 *   'signal' — full evaluation with a virtual position; emits signals only.
 *   'auto'   — additionally places market orders through OrderService
 *              (which itself no-ops unless the app runs in live mode).
 */
@Injectable()
export class StrategyEngineService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StrategyEngineService.name);
  private readonly EXCHANGE_ID = 'binance';
  private readonly SIGNAL_HISTORY = 30;
  private readonly MAX_SEED_CANDLES = 490;

  /** configs keyed by pair ('BTC-USDT') */
  private strategies = new Map<string, StrategyConfig>();
  /** enabled configs keyed by wsSymbol ('btcusdt') */
  private byWsSymbol = new Map<string, StrategyConfig>();
  private snapshots = new Map<string, StrategySnapshot>();
  private signals = new Map<string, StrategySignal[]>();
  /** pairs with an order action in flight — blocks re-entrant transitions */
  private busy = new Set<string>();

  private wsSub: Subscription | null = null;

  constructor(
    private readonly strategyRepository: StrategyRepository,
    private readonly binanceWsService: BinanceWsService,
    private readonly marketDataService: MarketDataService,
    private readonly orderService: OrderService,
    private readonly exchangeService: ExchangeService,
    private readonly eventService: EventService,
    @Inject(modeConfig.KEY)
    private readonly modeConfig: ModeConfig,
  ) {}

  async onModuleInit() {
    try {
      const configs = await this.strategyRepository.findAll();
      for (const config of configs) {
        this.strategies.set(config.pair, this.withDefaults(config));
      }
      await this.start();
    } catch (error) {
      this.logger.error(
        `Failed to initialize strategy engine: ${error.message}`,
        error.stack,
      );
    }
  }

  onModuleDestroy() {
    this.wsSub?.unsubscribe();
  }

  // ─── public API (used by the REST controller) ───────────

  getSnapshots(): StrategySnapshot[] {
    return Array.from(this.strategies.values()).map(
      (config) => this.snapshots.get(config.pair) ?? this.emptySnapshot(config),
    );
  }

  getSnapshot(pair: string): StrategySnapshot | null {
    const config = this.strategies.get(pair);
    if (!config) return null;
    return this.snapshots.get(pair) ?? this.emptySnapshot(config);
  }

  async createStrategy(
    pair: string,
    mode: StrategyMode = 'signal',
    params: Partial<StrategyParams> = {},
  ): Promise<StrategySnapshot> {
    if (this.strategies.has(pair)) {
      throw new Error(`Strategy for ${pair} already exists`);
    }
    const config: StrategyConfig = {
      pair,
      enabled: false,
      mode,
      params: { ...DEFAULT_STRATEGY_PARAMS, ...params },
      state: { ...INITIAL_STRATEGY_STATE },
    };
    await this.strategyRepository.save(config);
    this.strategies.set(pair, config);
    await this.start();
    return this.emptySnapshot(config);
  }

  async updateStrategy(
    pair: string,
    patch: {
      enabled?: boolean;
      mode?: StrategyMode;
      params?: Partial<StrategyParams>;
    },
  ): Promise<StrategySnapshot> {
    const config = this.strategies.get(pair);
    if (!config) {
      throw new Error(`Strategy for ${pair} not found`);
    }

    if (patch.enabled !== undefined) config.enabled = patch.enabled;
    if (patch.mode !== undefined) config.mode = patch.mode;
    if (patch.params) config.params = { ...config.params, ...patch.params };

    if (config.state.status === 'long' && patch.enabled === false) {
      this.logger.warn(
        `Strategy ${pair} disabled while holding a position — position management is paused, not closed`,
      );
    }

    await this.strategyRepository.update(pair, {
      enabled: config.enabled,
      mode: config.mode,
      params: config.params,
    });
    await this.start();
    return this.snapshots.get(pair) ?? this.emptySnapshot(config);
  }

  async deleteStrategy(pair: string): Promise<void> {
    const config = this.strategies.get(pair);
    if (config?.state.status === 'long') {
      this.logger.warn(
        `Deleting strategy ${pair} while holding a position — position is NOT closed automatically`,
      );
    }
    await this.strategyRepository.delete(pair);
    this.strategies.delete(pair);
    this.snapshots.delete(pair);
    this.signals.delete(pair);
    await this.start();
  }

  // ─── lifecycle ───────────────────────────────────────────

  /** (Re)build subscriptions from the current config set. Safe to call repeatedly. */
  private async start(): Promise<void> {
    if (this.modeConfig.isIdleMode) {
      this.logger.log('Idle mode: strategy engine inactive');
      return;
    }

    this.byWsSymbol.clear();
    const enabled = Array.from(this.strategies.values()).filter(
      (c) => c.enabled,
    );

    for (const config of enabled) {
      this.byWsSymbol.set(pairToWsSymbol(config.pair), config);
    }

    if (enabled.length === 0) {
      this.binanceWsService.updateStreams([]);
      this.logger.log('No enabled strategies — strategy engine idle');
      return;
    }

    await this.seedCandles(enabled);

    const streams: string[] = [];
    for (const config of enabled) {
      const wsSymbol = pairToWsSymbol(config.pair);
      for (const timeframe of this.timeframesOf(config)) {
        streams.push(buildKlineStreamName(wsSymbol, timeframe));
      }
    }

    if (this.wsSub) {
      this.binanceWsService.updateStreams(streams);
    } else {
      this.wsSub = this.binanceWsService.subscribe(streams).subscribe({
        next: (event) => this.onKline(event),
        error: (err) =>
          this.logger.error(`Strategy kline stream error: ${err.message}`),
      });
    }

    this.logger.log(
      `Strategy engine active — ${enabled.length} strategies, ${streams.length} streams`,
    );
  }

  private timeframesOf(config: StrategyConfig): string[] {
    const { regimeTimeframe, entryTimeframe } = config.params;
    return regimeTimeframe === entryTimeframe
      ? [entryTimeframe]
      : [regimeTimeframe, entryTimeframe];
  }

  private async seedCandles(configs: StrategyConfig[]): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const config of configs) {
      const wsSymbol = pairToWsSymbol(config.pair);
      const p = config.params;
      const regimeCount = Math.min(p.emaRegimeSlow + 60, this.MAX_SEED_CANDLES);
      const entryCount = Math.min(
        Math.max(
          p.emaSlow,
          p.atrPeriod * 3,
          p.adxPeriod * 3,
          p.rsiPeriod * 3,
          p.supertrendPeriod * 3,
        ) + 60,
        this.MAX_SEED_CANDLES,
      );

      tasks.push(
        this.marketDataService.seedHistoricalData(
          config.pair,
          wsSymbol,
          p.regimeTimeframe,
          regimeCount,
        ),
      );
      if (p.entryTimeframe !== p.regimeTimeframe) {
        tasks.push(
          this.marketDataService.seedHistoricalData(
            config.pair,
            wsSymbol,
            p.entryTimeframe,
            entryCount,
          ),
        );
      }
    }

    const results = await Promise.allSettled(tasks);
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length > 0) {
      this.logger.warn(
        `${failed.length}/${results.length} strategy candle seeds failed`,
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

    this.evaluate(config, event).catch((err) =>
      this.logger.error(
        `Strategy evaluation failed for ${config.pair}: ${err.message}`,
        err.stack,
      ),
    );
  }

  private async evaluate(
    config: StrategyConfig,
    event: KlineEvent,
  ): Promise<void> {
    const wsSymbol = pairToWsSymbol(config.pair);
    const params = config.params;
    const price = this.marketDataService.getCurrentPrice(wsSymbol);
    if (price === undefined) return;

    const regimeCandles = this.marketDataService.getClosedCandles(
      wsSymbol,
      params.regimeTimeframe,
    );
    const entryCandles = this.marketDataService.getClosedCandles(
      wsSymbol,
      params.entryTimeframe,
    );

    const regime =
      regimeCandles.length > 0 ? computeRegime(regimeCandles, params) : null;
    const entry =
      entryCandles.length > 0 ? computeEntry(entryCandles, params) : null;

    if (regime && entry && !this.busy.has(config.pair)) {
      const isClosedEntryCandle =
        event.timeframe === params.entryTimeframe && event.candle.isClosed;

      if (config.state.status === 'long' && config.state.position) {
        const position = config.state.position;

        // Ratchet the trailing stop only on closed entry-timeframe candles
        if (isClosedEntryCandle) {
          const newStop = computeTrailingStop(position, entry, price);
          if (newStop > position.stop) {
            position.stop = newStop;
            await this.persistState(config);
            this.logger.log(
              `${config.pair} trailing stop raised to ${newStop}`,
            );
          }
        }

        // Stop checks run on every tick — loss prevention first
        const decision = decideExit(
          position,
          price,
          regime,
          params,
          event.candle.timestamp,
        );
        if (decision) {
          await this.executeExit(config, decision, price);
        }
      } else if (
        config.state.status === 'flat' &&
        isClosedEntryCandle &&
        shouldEnter(regime, entry)
      ) {
        await this.executeEntry(config, entry, price);
      }
    }

    this.publishSnapshot(config, price, regime, entry);
  }

  // ─── transitions ─────────────────────────────────────────

  private async executeEntry(
    config: StrategyConfig,
    entry: EntrySnapshot,
    price: number,
  ): Promise<void> {
    if (entry.atr === null) return;

    this.busy.add(config.pair);
    try {
      const params = config.params;
      const stop = price - params.atrStopMultiplier * entry.atr;
      const equity = await this.getEquity(config);
      const quantity = positionSize(equity, price, stop, params);

      if (quantity <= 0) {
        this.logger.warn(
          `${config.pair} entry signal skipped: computed quantity is 0 (equity=${equity})`,
        );
        return;
      }

      const executed = await this.placeMarketOrder(
        config,
        'buy',
        quantity,
        price,
        'entry',
      );

      const now = Date.now();
      config.state = {
        status: 'long',
        position: {
          entryPrice: price,
          quantity,
          initialQuantity: quantity,
          initialStop: stop,
          stop,
          riskPerUnit: price - stop,
          partialDone: false,
          entryTimestamp: now,
          entryCandleTimestamp: this.lastClosedCandleTs(config),
          virtual: !executed,
        },
      };
      await this.persistState(config);

      this.emitSignal(config, {
        type: 'entry',
        side: 'buy',
        price,
        quantity,
        reason: `regime ok + EMA${params.emaFast}/${params.emaSlow} cross up, stop ${stop.toFixed(6)}`,
        executed,
      });
    } finally {
      this.busy.delete(config.pair);
    }
  }

  private async executeExit(
    config: StrategyConfig,
    decision: ExitDecision,
    price: number,
  ): Promise<void> {
    const position = config.state.position;
    if (!position) return;

    this.busy.add(config.pair);
    try {
      const quantity = position.quantity * decision.fraction;
      const executed = await this.placeMarketOrder(
        config,
        'sell',
        quantity,
        price,
        decision.type,
      );

      if (decision.fraction < 1) {
        position.quantity -= quantity;
        position.partialDone = true;
        if (
          decision.newStop !== undefined &&
          decision.newStop > position.stop
        ) {
          position.stop = decision.newStop;
        }
      } else {
        config.state = { status: 'flat', position: null };
      }
      await this.persistState(config);

      this.emitSignal(config, {
        type: decision.type,
        side: 'sell',
        price,
        quantity,
        reason: decision.reason,
        executed,
      });
    } finally {
      this.busy.delete(config.pair);
    }
  }

  /**
   * Place a real market order in auto mode; returns whether a live order
   * was actually submitted. Signal mode (or non-live app mode) keeps the
   * position virtual.
   */
  private async placeMarketOrder(
    config: StrategyConfig,
    side: 'buy' | 'sell',
    quantity: number,
    price: number,
    signalType: StrategySignalType,
  ): Promise<boolean> {
    if (config.mode !== 'auto') return false;

    const timestamp = Date.now();
    await this.orderService.placeOrder({
      uid: `strategy-${config.pair}-${signalType}-${timestamp}`,
      pair: config.pair,
      price: String(price),
      side,
      type: 'market',
      quantity: { type: 'fixed', value: String(quantity) },
      actionId: `strategy-${config.pair}-${signalType}-${timestamp}`,
      source: 'strategy',
    });

    return this.modeConfig.isLiveMode;
  }

  private async getEquity(config: StrategyConfig): Promise<number> {
    const fallback = config.params.maxPositionQuote;
    if (config.mode !== 'auto') return fallback;

    try {
      const balances = await this.exchangeService.getBalance(this.EXCHANGE_ID);
      const quoteAsset = config.pair.split('-')[1];
      const free = balances[quoteAsset]?.free ?? 0;
      return free > 0 ? free : fallback;
    } catch (err) {
      this.logger.warn(
        `Balance fetch failed for ${config.pair}, using maxPositionQuote as equity: ${err.message}`,
      );
      return fallback;
    }
  }

  private lastClosedCandleTs(config: StrategyConfig): number {
    const candles = this.marketDataService.getClosedCandles(
      pairToWsSymbol(config.pair),
      config.params.entryTimeframe,
      1,
    );
    return candles[0]?.timestamp ?? Date.now();
  }

  private async persistState(config: StrategyConfig): Promise<void> {
    try {
      await this.strategyRepository.updateState(config.pair, config.state);
    } catch (err) {
      this.logger.error(
        `Failed to persist strategy state for ${config.pair}: ${err.message}`,
      );
    }
  }

  // ─── signals & snapshots ─────────────────────────────────

  private emitSignal(
    config: StrategyConfig,
    partial: Omit<StrategySignal, 'pair' | 'mode' | 'timestamp'>,
  ): void {
    const signal: StrategySignal = {
      ...partial,
      pair: config.pair,
      mode: config.mode,
      timestamp: Date.now(),
    };

    const list = this.signals.get(config.pair) ?? [];
    list.unshift(signal);
    if (list.length > this.SIGNAL_HISTORY) list.pop();
    this.signals.set(config.pair, list);

    this.logger.log(
      `Strategy signal: ${signal.type} ${signal.side} ${signal.pair} @ ${signal.price} (${signal.executed ? 'executed' : 'signal only'}) — ${signal.reason}`,
    );
    this.eventService.emitStrategySignal(signal);
  }

  private publishSnapshot(
    config: StrategyConfig,
    price: number | null,
    regime: RegimeSnapshot | null,
    entry: EntrySnapshot | null,
  ): void {
    const position = config.state.position;
    const r = position && price !== null ? unrealizedR(position, price) : null;
    const pnlPct =
      position && price !== null && position.entryPrice > 0
        ? ((price - position.entryPrice) / position.entryPrice) * 100
        : null;

    const snapshot: StrategySnapshot = {
      pair: config.pair,
      enabled: config.enabled,
      mode: config.mode,
      params: config.params,
      price,
      regime,
      entry,
      state: config.state,
      unrealizedR: r,
      unrealizedPnlPct: pnlPct,
      signals: this.signals.get(config.pair) ?? [],
      updatedAt: Date.now(),
    };

    this.snapshots.set(config.pair, snapshot);
    this.eventService.emitStrategyUpdate(snapshot);
  }

  private emptySnapshot(config: StrategyConfig): StrategySnapshot {
    return {
      pair: config.pair,
      enabled: config.enabled,
      mode: config.mode,
      params: config.params,
      price: null,
      regime: null,
      entry: null,
      state: config.state,
      unrealizedR: null,
      unrealizedPnlPct: null,
      signals: this.signals.get(config.pair) ?? [],
      updatedAt: Date.now(),
    };
  }

  private withDefaults(config: StrategyConfig): StrategyConfig {
    return {
      ...config,
      params: { ...DEFAULT_STRATEGY_PARAMS, ...config.params },
      state: config.state ?? { ...INITIAL_STRATEGY_STATE },
    };
  }
}
