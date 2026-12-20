import { Logger } from '@nestjs/common';
import { Subject } from 'rxjs';
import { KlineEvent } from '../data-provider/data-provider.types';
import { BinanceWsService } from '../data-provider/binance-ws.service';
import { MarketDataService } from '../data-provider/market-data.service';
import { ExchangeService } from '../exchange/exchange.service';
import { EventService } from '../event/event.service';
import { RuleService } from '../rule/rule.service';
import { MaWatcherEngineService } from './ma-watcher-engine.service';
import { MaWatcherRepository } from './ma-watcher.repository';
import { MaCrossSignal, MaWatcherConfig } from './ma-watcher.types';

const MIN = 60_000;
/** Downtrend; one more candle closing at 101 flips SMA(2) above SMA(3). */
const SEED_CLOSES = [120, 115, 110, 105, 100, 95, 90];

function setup() {
  const kline$ = new Subject<KlineEvent>();
  const ws = {
    subscribe: jest.fn(() => kline$.asObservable()),
    updateStreams: jest.fn(),
  };

  let inFlightSeeds = 0;
  let maxInFlightSeeds = 0;
  const exchange = {
    loadMarkets: jest.fn(async () => undefined),
    fetchOHLCV: jest.fn(async () => {
      inFlightSeeds++;
      maxInFlightSeeds = Math.max(maxInFlightSeeds, inFlightSeeds);
      await new Promise((r) => setTimeout(r, 5));
      inFlightSeeds--;
      return SEED_CLOSES.map((c, i) => [i * MIN, c, c, c, c, 1]);
    }),
  };
  const exchangeService = { getExchange: () => exchange };
  const marketData = new MarketDataService(
    exchangeService as unknown as ExchangeService,
  );

  const saved = new Map<string, MaWatcherConfig>();
  const repository = {
    findAll: jest.fn(async () => [...saved.values()]),
    save: jest.fn(async (c: MaWatcherConfig) => void saved.set(c.pair, c)),
    update: jest.fn(async () => undefined),
    delete: jest.fn(async () => undefined),
  };
  const ruleService = { updateRule: jest.fn(async () => undefined) };
  const events = new EventService();
  const signals: MaCrossSignal[] = [];
  events.onMaCrossSignal$.subscribe((s) => signals.push(s));

  const engine = new MaWatcherEngineService(
    repository as unknown as MaWatcherRepository,
    ws as unknown as BinanceWsService,
    marketData,
    ruleService as unknown as RuleService,
    events,
    { isIdleMode: false, isPlaneMode: true, isLiveMode: false },
  );

  const closeCandle = (timeframe: string, close: number) =>
    kline$.next({
      wsSymbol: 'btcusdt',
      timeframe,
      candle: {
        timestamp: SEED_CLOSES.length * MIN,
        open: close,
        high: close,
        low: close,
        close,
        volume: 1,
        isClosed: true,
      },
    });

  return {
    engine,
    ws,
    ruleService,
    signals,
    closeCandle,
    maxInFlightSeeds: () => maxInFlightSeeds,
  };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('MaWatcherEngineService', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });
  afterEach(() => jest.restoreAllMocks());

  const base = {
    pair: 'BTC-USDT',
    periods: [2, 3, 5] as [number, number, number],
    timeframes: ['1m', '5m'],
    actionTimeframe: '1m',
    buyRuleUid: 'buy-rule',
  };

  it('activates the linked rule only for a cross on the action timeframe', async () => {
    const t = setup();
    await t.engine.createWatcher({ ...base, enabled: true });

    t.closeCandle('5m', 101); // informational timeframe
    await flush();
    expect(t.ruleService.updateRule).not.toHaveBeenCalled();
    expect(t.signals).toHaveLength(1);
    expect(t.signals[0]).toMatchObject({
      type: 'bullish',
      actionable: false,
      ruleUid: null,
      activated: false,
    });

    t.closeCandle('1m', 101); // action timeframe
    await flush();
    expect(t.ruleService.updateRule).toHaveBeenCalledTimes(1);
    expect(t.ruleService.updateRule).toHaveBeenCalledWith('buy-rule', {
      active: true,
    });
    expect(t.signals[1]).toMatchObject({
      timeframe: '1m',
      type: 'bullish',
      actionable: true,
      activated: true,
    });
  });

  it('does not activate anything while seeding/priming from history', async () => {
    const t = setup();
    await t.engine.createWatcher({ ...base, enabled: true });
    expect(t.ruleService.updateRule).not.toHaveBeenCalled();
    expect(t.signals).toHaveLength(0);
  });

  it('serializes overlapping restarts', async () => {
    const t = setup();
    await t.engine.createWatcher({ ...base, enabled: true });
    await Promise.all([
      t.engine.updateWatcher('BTC-USDT', { timeframes: ['1m'] }),
      t.engine.updateWatcher('BTC-USDT', { timeframes: ['1m', '15m'] }),
      t.engine.createWatcher({ ...base, pair: 'ETH-USDT', enabled: true }),
    ]);
    // One restart seeds at most BTC(2 tfs) + ETH(2 tfs) at a time;
    // overlapping restarts would have ~12 fetches in flight.
    expect(t.maxInFlightSeeds()).toBeLessThanOrEqual(4);
    expect(t.ws.subscribe).toHaveBeenCalledTimes(1);
  });

  it('ignores unknown patch fields and rejects invalid configs', async () => {
    const t = setup();
    await t.engine.createWatcher({ ...base });

    await t.engine.updateWatcher('BTC-USDT', {
      pair: 'ETH-USDT',
      enabled: true,
    } as never);
    expect(t.engine.getSnapshotFor('BTC-USDT')).toMatchObject({
      pair: 'BTC-USDT',
      enabled: true,
    });

    await expect(
      t.engine.updateWatcher('BTC-USDT', { periods: [25, 7, 99] }),
    ).rejects.toThrow(/ascending/);
    await expect(
      t.engine.updateWatcher('BTC-USDT', { timeframes: ['2m'] }),
    ).rejects.toThrow(/timeframes/);
    expect(t.engine.getSnapshotFor('BTC-USDT')).toMatchObject({
      periods: [2, 3, 5],
      timeframes: ['1m', '5m'],
    });
  });
});
