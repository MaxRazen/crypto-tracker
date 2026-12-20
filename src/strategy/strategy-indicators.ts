import talib from 'talib';
import { Candle } from '../data-provider/data-provider.types';

/**
 * Indicator helpers for the strategy engine.
 *
 * Unlike the rule-engine's IndicatorService (close-only, single value),
 * these operate on full OHLC candles and return full output series so the
 * engine can detect crossovers (previous vs current value).
 */

function execTalib(params: Record<string, unknown>): number[] {
  const result = talib.execute(params as never) as {
    result?: { outReal?: number[] };
  };
  return result?.result?.outReal ?? [];
}

export function sma(closes: number[], period: number): number[] {
  if (closes.length < period) return [];
  return execTalib({
    name: 'SMA',
    startIdx: 0,
    endIdx: closes.length - 1,
    inReal: closes,
    optInTimePeriod: period,
  });
}

export function ema(closes: number[], period: number): number[] {
  if (closes.length < period) return [];
  return execTalib({
    name: 'EMA',
    startIdx: 0,
    endIdx: closes.length - 1,
    inReal: closes,
    optInTimePeriod: period,
  });
}

export function rsi(closes: number[], period: number): number[] {
  if (closes.length <= period) return [];
  return execTalib({
    name: 'RSI',
    startIdx: 0,
    endIdx: closes.length - 1,
    inReal: closes,
    optInTimePeriod: period,
  });
}

export function atr(candles: Candle[], period: number): number[] {
  if (candles.length <= period) return [];
  return execTalib({
    name: 'ATR',
    startIdx: 0,
    endIdx: candles.length - 1,
    high: candles.map((c) => c.high),
    low: candles.map((c) => c.low),
    close: candles.map((c) => c.close),
    optInTimePeriod: period,
  });
}

export function adx(candles: Candle[], period: number): number[] {
  if (candles.length <= period * 2) return [];
  return execTalib({
    name: 'ADX',
    startIdx: 0,
    endIdx: candles.length - 1,
    high: candles.map((c) => c.high),
    low: candles.map((c) => c.low),
    close: candles.map((c) => c.close),
    optInTimePeriod: period,
  });
}

export type SupertrendPoint = {
  value: number;
  direction: 'up' | 'down';
};

/**
 * Supertrend indicator (not available in TA-Lib; standard derivation from ATR).
 *
 * In an uptrend the line sits below price (support, only moves up);
 * in a downtrend above price (resistance, only moves down).
 * Returned array is aligned to the tail of `candles`.
 */
export function supertrend(
  candles: Candle[],
  period: number,
  multiplier: number,
): SupertrendPoint[] {
  const atrValues = atr(candles, period);
  if (atrValues.length === 0) return [];

  // ATR output is shorter than input; align candles to the ATR tail.
  const offset = candles.length - atrValues.length;
  const points: SupertrendPoint[] = [];

  let prevFinalUpper = Infinity;
  let prevFinalLower = -Infinity;
  let prevDirection: 'up' | 'down' = 'up';

  for (let i = 0; i < atrValues.length; i++) {
    const candle = candles[offset + i];
    const prevClose = candles[offset + i - 1]?.close ?? candle.close;
    const mid = (candle.high + candle.low) / 2;
    const basicUpper = mid + multiplier * atrValues[i];
    const basicLower = mid - multiplier * atrValues[i];

    const finalUpper =
      basicUpper < prevFinalUpper || prevClose > prevFinalUpper
        ? basicUpper
        : prevFinalUpper;
    const finalLower =
      basicLower > prevFinalLower || prevClose < prevFinalLower
        ? basicLower
        : prevFinalLower;

    let direction: 'up' | 'down';
    if (candle.close > prevFinalUpper) {
      direction = 'up';
    } else if (candle.close < prevFinalLower) {
      direction = 'down';
    } else {
      direction = prevDirection;
    }

    points.push({
      value: direction === 'up' ? finalLower : finalUpper,
      direction,
    });

    prevFinalUpper = finalUpper;
    prevFinalLower = finalLower;
    prevDirection = direction;
  }

  return points;
}

export function last<T>(arr: T[]): T | null {
  return arr.length > 0 ? arr[arr.length - 1] : null;
}

/**
 * True when `fast` crossed above `slow` at the last element:
 * fast was <= slow on the previous value and is > on the current one.
 * Series are compared tail-aligned (both end at the latest candle).
 */
export function crossedAbove(fast: number[], slow: number[]): boolean {
  if (fast.length < 2 || slow.length < 2) return false;
  const fCurr = fast[fast.length - 1];
  const fPrev = fast[fast.length - 2];
  const sCurr = slow[slow.length - 1];
  const sPrev = slow[slow.length - 2];
  return fPrev <= sPrev && fCurr > sCurr;
}
