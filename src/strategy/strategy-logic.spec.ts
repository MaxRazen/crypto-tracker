import { Candle } from '../data-provider/data-provider.types';
import { crossedAbove, supertrend } from './strategy-indicators';
import {
  computeTrailingStop,
  decideExit,
  positionSize,
  timeframeToMs,
  unrealizedR,
} from './strategy-logic';
import {
  DEFAULT_STRATEGY_PARAMS,
  EntrySnapshot,
  RegimeSnapshot,
  StrategyPosition,
} from './strategy.types';

function candle(close: number, spreadPct = 0.01): Candle {
  return {
    timestamp: 0,
    open: close,
    high: close * (1 + spreadPct),
    low: close * (1 - spreadPct),
    close,
    volume: 1,
    isClosed: true,
  };
}

function trendCandles(start: number, count: number, stepPct: number): Candle[] {
  const candles: Candle[] = [];
  let price = start;
  for (let i = 0; i < count; i++) {
    candles.push({ ...candle(price), timestamp: i * 60_000 });
    price *= 1 + stepPct;
  }
  return candles;
}

const params = DEFAULT_STRATEGY_PARAMS;

const okRegime: RegimeSnapshot = {
  emaFast: 110,
  emaSlow: 100,
  adx: 30,
  rsi: 60,
  trendUp: true,
  trending: true,
  momentumOk: true,
  ok: true,
};

function makePosition(
  overrides: Partial<StrategyPosition> = {},
): StrategyPosition {
  return {
    entryPrice: 100,
    quantity: 1,
    initialQuantity: 1,
    initialStop: 98,
    stop: 98,
    riskPerUnit: 2,
    partialDone: false,
    entryTimestamp: 0,
    entryCandleTimestamp: 0,
    virtual: true,
    ...overrides,
  };
}

describe('strategy-logic', () => {
  describe('positionSize', () => {
    it('risks riskPerTradePct of equity over the stop distance', () => {
      // equity 10000, risk 1% = 100 quote, stop distance 2 → 50 units,
      // but notional cap (maxPositionQuote 1000) limits to 10 units
      const qty = positionSize(10_000, 100, 98, params);
      expect(qty).toBeCloseTo(10);
    });

    it('caps notional at maxPositionQuote', () => {
      const qty = positionSize(1_000_000, 100, 99.9, params);
      expect(qty * 100).toBeLessThanOrEqual(params.maxPositionQuote + 1e-9);
    });

    it('returns 0 for invalid stop or equity', () => {
      expect(positionSize(1000, 100, 101, params)).toBe(0);
      expect(positionSize(0, 100, 98, params)).toBe(0);
    });
  });

  describe('decideExit', () => {
    it('exits fully when price hits the stop', () => {
      const decision = decideExit(makePosition(), 97.9, okRegime, params, 0);
      expect(decision?.type).toBe('exit_stop');
      expect(decision?.fraction).toBe(1);
    });

    it('takes partial profit at the configured R multiple with breakeven stop', () => {
      // +1.5R on riskPerUnit 2 → price 103
      const decision = decideExit(makePosition(), 103, okRegime, params, 0);
      expect(decision?.type).toBe('partial_take_profit');
      expect(decision?.fraction).toBeCloseTo(0.5);
      expect(decision?.newStop).toBe(100);
    });

    it('does not take partial profit twice', () => {
      const decision = decideExit(
        makePosition({ partialDone: true, stop: 100 }),
        103,
        okRegime,
        params,
        0,
      );
      expect(decision).toBeNull();
    });

    it('exits on regime flip', () => {
      const flipped = { ...okRegime, emaFast: 95, emaSlow: 100 };
      const decision = decideExit(makePosition(), 101, flipped, params, 0);
      expect(decision?.type).toBe('exit_regime');
    });

    it('exits on ADX collapse below the exit threshold', () => {
      const weak = { ...okRegime, adx: 10 };
      const decision = decideExit(makePosition(), 101, weak, params, 0);
      expect(decision?.type).toBe('exit_regime');
    });

    it('applies the time stop only to flat positions', () => {
      const lateTs =
        params.timeStopCandles * timeframeToMs(params.entryTimeframe);
      // +0.25R after 48 candles → time stop
      const flat = decideExit(makePosition(), 100.5, okRegime, params, lateTs);
      expect(flat?.type).toBe('exit_time');
      // +1R after 48 candles → keep riding (partial threshold not reached)
      const winning = decideExit(makePosition(), 102, okRegime, params, lateTs);
      expect(winning).toBeNull();
    });

    it('prioritizes the stop over everything else', () => {
      const flipped = { ...okRegime, emaFast: 95, emaSlow: 100, adx: 5 };
      const decision = decideExit(makePosition(), 90, flipped, params, 1e12);
      expect(decision?.type).toBe('exit_stop');
    });
  });

  describe('computeTrailingStop', () => {
    const entrySnap: EntrySnapshot = {
      emaFast: null,
      emaSlow: null,
      rsi: null,
      atr: null,
      supertrend: 99,
      supertrendDirection: 'up',
      stopDistancePct: null,
      volatilityOk: true,
      crossedUp: false,
    };

    it('ratchets up to the supertrend line', () => {
      expect(computeTrailingStop(makePosition(), entrySnap, 105)).toBe(99);
    });

    it('never lowers the stop', () => {
      const position = makePosition({ stop: 100 });
      expect(computeTrailingStop(position, entrySnap, 105)).toBe(100);
    });

    it('ignores the supertrend line in a downtrend', () => {
      const down = {
        ...entrySnap,
        supertrendDirection: 'down' as const,
        supertrend: 104,
      };
      expect(computeTrailingStop(makePosition(), down, 105)).toBe(98);
    });
  });

  describe('unrealizedR', () => {
    it('computes R multiples from initial risk', () => {
      expect(unrealizedR(makePosition(), 102)).toBeCloseTo(1);
      expect(unrealizedR(makePosition(), 98)).toBeCloseTo(-1);
    });
  });

  describe('timeframeToMs', () => {
    it('parses common timeframes', () => {
      expect(timeframeToMs('15m')).toBe(15 * 60_000);
      expect(timeframeToMs('1h')).toBe(3_600_000);
      expect(timeframeToMs('bogus')).toBe(0);
    });
  });
});

describe('strategy-indicators', () => {
  describe('crossedAbove', () => {
    it('detects a cross on the last element only', () => {
      expect(crossedAbove([1, 3], [2, 2])).toBe(true);
      expect(crossedAbove([3, 4], [2, 2])).toBe(false); // already above
      expect(crossedAbove([3, 1], [2, 2])).toBe(false); // crossed down
    });
  });

  describe('supertrend', () => {
    it('flags an uptrend below price for steadily rising candles', () => {
      const candles = trendCandles(100, 60, 0.01);
      const points = supertrend(candles, 10, 3);
      expect(points.length).toBeGreaterThan(0);
      const lastPoint = points[points.length - 1];
      expect(lastPoint.direction).toBe('up');
      expect(lastPoint.value).toBeLessThan(candles[candles.length - 1].close);
    });

    it('flags a downtrend above price for steadily falling candles', () => {
      const candles = trendCandles(100, 60, -0.01);
      const points = supertrend(candles, 10, 3);
      const lastPoint = points[points.length - 1];
      expect(lastPoint.direction).toBe('down');
      expect(lastPoint.value).toBeGreaterThan(
        candles[candles.length - 1].close,
      );
    });
  });
});
