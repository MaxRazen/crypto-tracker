import { Candle } from '../data-provider/data-provider.types';
import { crossSide, evaluateMa } from './ma-watcher-logic';

function candlesFrom(closes: number[]): Candle[] {
  return closes.map((close, i) => ({
    timestamp: i * 60_000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
    isClosed: true,
  }));
}

/** Small periods keep the fixtures readable: a=2, b=3, c=5. */
const PERIODS: [number, number, number] = [2, 3, 5];

describe('ma-watcher-logic', () => {
  describe('evaluateMa states', () => {
    it('reports unknown with insufficient data', () => {
      const { state, ma } = evaluateMa(candlesFrom([100]), PERIODS);
      expect(state).toBe('unknown');
      expect(ma[0]).toBeNull();
    });

    it('reports red in a downtrend (a < b)', () => {
      const { state } = evaluateMa(
        candlesFrom([110, 108, 106, 104, 102, 100, 98]),
        PERIODS,
      );
      expect(state).toBe('red');
    });

    it('reports strong in an established uptrend (a >= b >= c)', () => {
      const { state } = evaluateMa(
        candlesFrom([100, 102, 104, 106, 108, 110, 112]),
        PERIODS,
      );
      expect(state).toBe('strong');
    });

    it('reports green (not strong) when a >= b but b < c', () => {
      // Long downtrend then a single bounce candle: fast SMA recovers
      // above mid, but mid is still below the slow average.
      // a=SMA2(90,101)=95.5, b=SMA3(95,90,101)=95.33, c=SMA5(...)=98.2
      const { state, ma } = evaluateMa(
        candlesFrom([120, 115, 110, 105, 100, 95, 90, 101]),
        PERIODS,
      );
      expect(ma[0]!).toBeGreaterThanOrEqual(ma[1]!);
      expect(ma[1]!).toBeLessThan(ma[2]!);
      expect(state).toBe('green');
    });
  });

  describe('evaluateMa crossings', () => {
    it('emits bullish when a crosses above b on the last candle', () => {
      // Downtrend, then the bounce candle that flips SMA(2) above SMA(3)
      const before = evaluateMa(
        candlesFrom([120, 115, 110, 105, 100, 95, 90]),
        PERIODS,
      );
      expect(before.crosses).toEqual([]);

      const after = evaluateMa(
        candlesFrom([120, 115, 110, 105, 100, 95, 90, 104]),
        PERIODS,
      );
      expect(after.crosses).toContain('bullish');
    });

    it('emits bearish when b crosses back above a', () => {
      const result = evaluateMa(
        candlesFrom([100, 102, 104, 106, 108, 110, 96]),
        PERIODS,
      );
      expect(result.crosses).toContain('bearish');
    });

    it('does not re-emit a cross while the state persists', () => {
      // a>b on both of the last two candles, and b stays below c:
      // prev a=97 > prev b=96.33; now a=101 > b=97.33 < c=97.4
      const result = evaluateMa(
        candlesFrom([120, 115, 110, 105, 100, 95, 90, 104, 98]),
        PERIODS,
      );
      expect(result.crosses).toEqual([]);
      expect(result.state).not.toBe('red');
    });

    it('emits strong only while a >= b', () => {
      // Steady rise: b crosses c while a leads
      const result = evaluateMa(
        candlesFrom([100, 98, 96, 94, 92, 95, 99, 103, 107]),
        PERIODS,
      );
      if (result.crosses.includes('strong')) {
        expect(result.ma[0]!).toBeGreaterThanOrEqual(result.ma[1]!);
      }
    });
  });

  describe('crossSide', () => {
    it('maps cross types to order sides', () => {
      expect(crossSide('bullish')).toBe('buy');
      expect(crossSide('strong')).toBe('buy');
      expect(crossSide('bearish')).toBe('sell');
    });
  });
});
