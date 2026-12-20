import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Candle } from '../../data-provider/data-provider.types';
import { DEFAULT_STRATEGY_PARAMS, StrategyParams } from '../strategy.types';
import { BacktestDataService } from './backtest-data.service';
import { BacktestRunner } from './backtest-runner';
import { BacktestCosts } from './backtest.types';

const TF_MS = 15 * 60_000;

/**
 * Fast-reacting parameters on a single timeframe so a short synthetic price
 * path can exercise the full entry → manage → exit cycle. Regime EMAs are
 * faster than the entry pair so the regime is already green when the entry
 * cross fires.
 */
const params: StrategyParams = {
  ...DEFAULT_STRATEGY_PARAMS,
  regimeTimeframe: '15m',
  entryTimeframe: '15m',
  emaRegimeFast: 3,
  emaRegimeSlow: 5,
  adxPeriod: 4,
  adxEntryMin: 1,
  adxExitMin: 0, // ADX-collapse exit disabled
  rsiPeriod: 4,
  emaFast: 4,
  emaSlow: 9,
  atrPeriod: 4,
  atrStopMultiplier: 2,
  minStopDistancePct: 0,
  supertrendPeriod: 4,
  supertrendMultiplier: 3,
  riskPerTradePct: 1,
  maxPositionQuote: 1_000_000,
  partialTakeProfitR: 1.5,
  partialTakeProfitPct: 50,
  timeStopCandles: 10_000, // time stop disabled
  timeStopMinR: 0,
};

const costs: BacktestCosts = { feePct: 0.1, slippagePct: 0.03 };

/** Piecewise geometric price path → candles (open = previous close). */
function makeCandles(segments: { count: number; stepPct: number }[]): Candle[] {
  const candles: Candle[] = [];
  let price = 100;
  let i = 0;
  for (const segment of segments) {
    for (let k = 0; k < segment.count; k++) {
      const open = price;
      const close = price * (1 + segment.stepPct / 100);
      candles.push({
        timestamp: i * TF_MS,
        open,
        high: Math.max(open, close) * 1.002,
        low: Math.min(open, close) * 0.998,
        close,
        volume: 1,
        isClosed: true,
      });
      price = close;
      i++;
    }
  }
  return candles;
}

function run(
  candles: Candle[],
  overrides: { from?: number; to?: number; costs?: BacktestCosts } = {},
) {
  return new BacktestRunner().run({
    pair: 'TEST-USDT',
    params,
    costs: overrides.costs ?? costs,
    initialEquity: 10_000,
    regimeCandles: candles,
    entryCandles: candles,
    from: overrides.from ?? 0,
    to: overrides.to ?? candles[candles.length - 1].timestamp + TF_MS,
  });
}

// decline → strong rally → crash: entry during the rally, stopped out in the crash
const declineRallyCrash = makeCandles([
  { count: 40, stepPct: -0.3 },
  { count: 30, stepPct: 1.5 },
  { count: 10, stepPct: -5 },
]);

describe('BacktestRunner', () => {
  it('opens a position in the rally and stops out in the crash', () => {
    const result = run(declineRallyCrash);

    expect(result.trades.length).toBeGreaterThanOrEqual(1);
    expect(result.trades.some((t) => t.exitType === 'exit_stop')).toBe(true);

    const trade = result.trades[0];
    expect(trade.entryTime).toBeGreaterThan(40 * TF_MS); // not during the decline
    expect(trade.riskPerUnit).toBeGreaterThan(0);
    expect(trade.initialStop).toBeLessThan(trade.entryPrice);
  });

  it('conserves equity: final equity equals initial plus realized net PnL', () => {
    const result = run(declineRallyCrash);
    const totalNet = result.trades.reduce((acc, t) => acc + t.netPnl, 0);
    expect(result.finalEquity).toBeCloseTo(result.initialEquity + totalNet, 6);
  });

  it('applies slippage and fees against the trader', () => {
    const result = run(declineRallyCrash);
    const trade = result.trades[0];

    expect(trade.entryFillPrice).toBeGreaterThan(trade.entryPrice);
    expect(trade.fees).toBeGreaterThan(0);
    expect(trade.netPnl).toBeLessThan(trade.grossPnl);
    for (const f of trade.fills) {
      if (f.side === 'sell') expect(f.fillPrice).toBeLessThan(f.price + 1e-9);
    }

    const noCosts = run(declineRallyCrash, {
      costs: { feePct: 0, slippagePct: 0 },
    });
    expect(noCosts.trades[0].netPnl).toBeCloseTo(noCosts.trades[0].grossPnl, 9);
  });

  it('takes a partial profit and moves the stop to breakeven in a long rally', () => {
    const rallyOnly = makeCandles([
      { count: 40, stepPct: -0.3 },
      { count: 60, stepPct: 1.5 },
    ]);
    const result = run(rallyOnly);

    const withPartial = result.trades.find((t) => t.tookPartial);
    expect(withPartial).toBeDefined();
    const partialFill = withPartial!.fills.find(
      (f) => f.type === 'partial_take_profit',
    );
    expect(partialFill).toBeDefined();
    // partial sells half of the initial quantity at the +1.5R target
    expect(partialFill!.quantity).toBeCloseTo(withPartial!.quantity / 2, 9);
    expect(partialFill!.price).toBeCloseTo(
      withPartial!.entryPrice + 1.5 * withPartial!.riskPerUnit,
      9,
    );
  });

  it('force-closes an open position at the end of data', () => {
    const rallyOnly = makeCandles([
      { count: 40, stepPct: -0.3 },
      { count: 30, stepPct: 1.5 },
    ]);
    const result = run(rallyOnly);

    expect(result.openPositionForcedClosed).toBe(true);
    const lastTrade = result.trades[result.trades.length - 1];
    expect(lastTrade.exitType).toBe('end_of_data');
    // equity identity still holds after the forced close
    const totalNet = result.trades.reduce((acc, t) => acc + t.netPnl, 0);
    expect(result.finalEquity).toBeCloseTo(result.initialEquity + totalNet, 6);
  });

  it('uses candles before `from` as warm-up only', () => {
    const from = 50 * TF_MS;
    const result = run(declineRallyCrash, { from });
    for (const trade of result.trades) {
      expect(trade.entryTime).toBeGreaterThanOrEqual(from);
    }

    const noData = run(declineRallyCrash, { from: 1e15 });
    expect(noData.trades).toHaveLength(0);
  });

  it('produces a chronological equity curve within the evaluated range', () => {
    const from = 50 * TF_MS;
    const result = run(declineRallyCrash, { from });
    expect(result.equityCurve.length).toBeGreaterThan(0);
    expect(result.equityCurve[0].timestamp).toBeGreaterThanOrEqual(from);
    for (let i = 1; i < result.equityCurve.length; i++) {
      expect(result.equityCurve[i].timestamp).toBeGreaterThan(
        result.equityCurve[i - 1].timestamp,
      );
    }
  });

  it('computes metrics consistent with the trade list', () => {
    const result = run(declineRallyCrash);
    const m = result.metrics;
    expect(m.tradeCount).toBe(result.trades.length);
    expect(m.netPnl).toBeCloseTo(
      result.trades.reduce((acc, t) => acc + t.netPnl, 0),
      6,
    );
    expect(m.maxDrawdownPct).toBeGreaterThanOrEqual(0);
    const exitSum = Object.values(m.exitTypeCounts).reduce((a, b) => a + b, 0);
    expect(exitSum).toBe(m.tradeCount);
  });
});

describe('BacktestDataService', () => {
  const tfMs = 15 * 60_000;
  // aligned "now" far in the future is irrelevant; generate a fully closed range in the past
  const start = Math.floor((Date.now() - 30 * 86_400_000) / tfMs) * tfMs;

  function ohlcvRow(ts: number): number[] {
    return [ts, 100, 101, 99, 100.5, 5];
  }

  function stubExchange() {
    const fetchOHLCV = jest.fn(
      async (_symbol: string, _tf: string, since: number, limit: number) => {
        const rows: number[][] = [];
        for (let i = 0; i < limit; i++) {
          const ts = since + i * tfMs;
          if (ts > start + 5000 * tfMs) break; // exchange has finite history
          rows.push(ohlcvRow(ts));
        }
        return rows;
      },
    );
    return { fetchOHLCV };
  }

  let cacheDir: string;
  beforeEach(() => {
    cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backtest-cache-'));
  });
  afterEach(() => {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  });

  it('paginates past the per-request limit and returns the requested range', async () => {
    const exchange = stubExchange();
    const service = new BacktestDataService(cacheDir, exchange, () => {});

    const from = start;
    const to = start + 2499 * tfMs; // 2500 candles → 3 pages of 1000
    const candles = await service.getCandles('BTC-USDT', '15m', from, to);

    expect(candles).toHaveLength(2500);
    expect(candles[0].timestamp).toBe(from);
    expect(candles[candles.length - 1].timestamp).toBe(to);
    expect(exchange.fetchOHLCV).toHaveBeenCalledTimes(3);
    expect(exchange.fetchOHLCV).toHaveBeenCalledWith(
      'BTC/USDT',
      '15m',
      from,
      1000,
    );
  });

  it('serves repeat requests from cache and only fetches missing tails', async () => {
    const exchange = stubExchange();
    const service = new BacktestDataService(cacheDir, exchange, () => {});

    await service.getCandles('BTC-USDT', '15m', start, start + 999 * tfMs);
    expect(exchange.fetchOHLCV).toHaveBeenCalledTimes(1);

    // fully covered by cache → no new fetches
    const cached = await service.getCandles(
      'BTC-USDT',
      '15m',
      start + 100 * tfMs,
      start + 500 * tfMs,
    );
    expect(cached).toHaveLength(401);
    expect(exchange.fetchOHLCV).toHaveBeenCalledTimes(1);

    // extends past the cached range → fetches only the tail
    await service.getCandles('BTC-USDT', '15m', start, start + 1499 * tfMs);
    expect(exchange.fetchOHLCV).toHaveBeenCalledTimes(2);
    expect(exchange.fetchOHLCV).toHaveBeenLastCalledWith(
      'BTC/USDT',
      '15m',
      start + 1000 * tfMs,
      1000,
    );
  });

  it('never returns candles that have not closed yet', async () => {
    const exchange = stubExchange();
    const service = new BacktestDataService(cacheDir, exchange, () => {});
    const candles = await service.getCandles(
      'BTC-USDT',
      '15m',
      Date.now() - 10 * tfMs,
      Date.now() + 10 * tfMs,
    );
    const lastClosedOpen = Math.floor(Date.now() / tfMs) * tfMs - tfMs;
    for (const c of candles) {
      expect(c.timestamp).toBeLessThanOrEqual(lastClosedOpen);
    }
  });
});
