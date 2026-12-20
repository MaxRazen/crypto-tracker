import { Candle } from '../data-provider/data-provider.types';
import { crossedAbove, last, sma } from '../strategy/strategy-indicators';
import { MaCellState, MaCrossType } from './ma-watcher.types';

/**
 * Pure evaluation logic for the MA watcher.
 * The engine service feeds closed candles in; these decide state and crosses.
 */

export type MaEvaluation = {
  /** Latest SMA values [a, b, c]. */
  ma: [number | null, number | null, number | null];
  state: MaCellState;
  /** Crosses that happened on the last closed candle, in signal order. */
  crosses: MaCrossType[];
};

export function evaluateMa(
  candles: Candle[],
  periods: [number, number, number],
): MaEvaluation {
  const closes = candles.map((c) => c.close);
  const [pa, pb, pc] = periods;

  const seriesA = sma(closes, pa);
  const seriesB = sma(closes, pb);
  const seriesC = sma(closes, pc);

  const a = last(seriesA);
  const b = last(seriesB);
  const c = last(seriesC);

  let state: MaCellState = 'unknown';
  if (a !== null && b !== null) {
    if (a >= b) {
      state = c !== null && b >= c ? 'strong' : 'green';
    } else {
      state = 'red';
    }
  }

  const crosses: MaCrossType[] = [];
  // Bearish first: loss prevention has priority if a candle somehow
  // produces contradictory crossings.
  if (crossedAbove(seriesB, seriesA)) {
    crosses.push('bearish');
  }
  if (crossedAbove(seriesA, seriesB)) {
    crosses.push('bullish');
  }
  if (crossedAbove(seriesB, seriesC) && a !== null && b !== null && a >= b) {
    crosses.push('strong');
  }

  return { ma: [a, b, c], state, crosses };
}

export function crossSide(type: MaCrossType): 'buy' | 'sell' {
  return type === 'bearish' ? 'sell' : 'buy';
}
