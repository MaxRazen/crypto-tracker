import { Logger } from '@nestjs/common';
import { Subject } from 'rxjs';
import { EventService } from '../event/event.service';
import { BinanceWsService } from './binance-ws.service';
import { DataProviderService } from './data-provider.service';
import { KlineEvent, SubscriptionInfo } from './data-provider.types';
import { MarketDataService } from './market-data.service';

function sub(pair: string, seedMs: number): SubscriptionInfo {
  const wsSymbol = pair.replace('-', '').toLowerCase();
  return {
    pair,
    wsSymbol,
    ccxtSymbol: pair.replace('-', '/'),
    timeframes: new Set(['1m']),
    // abuse the candle count to carry the fake seeding latency
    requiredCandles: new Map([['1m', seedMs]]),
  };
}

describe('DataProviderService', () => {
  let kline$: Subject<KlineEvent>;
  let ws: { subscribe: jest.Mock; updateStreams: jest.Mock };
  let service: DataProviderService;
  let ticks: KlineEvent[];

  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    kline$ = new Subject<KlineEvent>();
    ws = {
      subscribe: jest.fn(() => kline$.asObservable()),
      updateStreams: jest.fn(),
    };
    const marketData = {
      seedHistoricalData: jest.fn(
        (_p: string, _s: string, _tf: string, latencyMs: number) =>
          new Promise<void>((r) => setTimeout(r, latencyMs)),
      ),
      updateCandle: jest.fn(),
    };
    service = new DataProviderService(
      ws as unknown as BinanceWsService,
      marketData as unknown as MarketDataService,
      new EventService(),
      { isIdleMode: false, isPlaneMode: true, isLiveMode: false },
    );
    ticks = [];
    service.onMarketUpdate$.subscribe((t) => ticks.push(t));
  });

  afterEach(() => jest.restoreAllMocks());

  it('runs overlapping hot reloads one at a time, in call order', async () => {
    const order: string[] = [];
    const a = service.reinitialize([sub('BTC-USDT', 40)]).then(() => {
      order.push('A done');
    });
    const b = service.reinitialize([sub('BTC-USDT', 1), sub('ETH-USDT', 1)]);
    void b.then(() => order.push('B done'));
    await Promise.all([a, b]);

    // A's caller (rule-engine reload) continues before B starts seeding, so
    // B's rule set is the one loaded last
    expect(order).toEqual(['A done', 'B done']);
    const lastStreams = ws.subscribe.mock.calls.at(-1)![0];
    expect(lastStreams).toEqual(['btcusdt@kline_1m', 'ethusdt@kline_1m']);
  });

  it('keeps a single kline subscription across reloads (no duplicate ticks)', async () => {
    await service.initialize([sub('BTC-USDT', 1)]);
    await Promise.all([
      service.reinitialize([sub('BTC-USDT', 5)]),
      service.reinitialize([sub('BTC-USDT', 1)]),
    ]);

    kline$.next({
      wsSymbol: 'btcusdt',
      timeframe: '1m',
      candle: {
        timestamp: 0,
        open: 1,
        high: 1,
        low: 1,
        close: 1,
        volume: 1,
        isClosed: false,
      },
    });
    expect(ticks).toHaveLength(1);
  });
});
