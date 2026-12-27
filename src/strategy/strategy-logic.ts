import { Candle } from '../data-provider/data-provider.types';
import {
  EntrySnapshot,
  RegimeSnapshot,
  StrategyParams,
  StrategyPosition,
  StrategySignalType,
} from './strategy.types';
import {
  adx,
  atr,
  crossedAbove,
  ema,
  last,
  rsi,
  supertrend,
} from './strategy-indicators';

/**
 * Pure decision functions for the trend-pullback strategy.
 * No I/O, no state — the engine service orchestrates, these decide.
 * See doc/strategy-engine.md for the strategy definition.
 */

// ─── Snapshots ────────────────────────────────────────────

export function computeRegime(
  candles: Candle[],
  params: StrategyParams,
): RegimeSnapshot {
  const closes = candles.map((c) => c.close);
  const emaFast = last(ema(closes, params.emaRegimeFast));
  const emaSlow = last(ema(closes, params.emaRegimeSlow));
  const adxValue = last(adx(candles, params.adxPeriod));
  const rsiValue = last(rsi(closes, params.rsiPeriod));

  const trendUp = emaFast !== null && emaSlow !== null && emaFast > emaSlow;
  const trending = adxValue !== null && adxValue >= params.adxEntryMin;
  const momentumOk = rsiValue !== null && rsiValue > 50;

  return {
    emaFast,
    emaSlow,
    adx: adxValue,
    rsi: rsiValue,
    trendUp,
    trending,
    momentumOk,
    ok: trendUp && trending && momentumOk,
  };
}

export function computeEntry(
  candles: Candle[],
  params: StrategyParams,
): EntrySnapshot {
  const closes = candles.map((c) => c.close);
  const emaFastSeries = ema(closes, params.emaFast);
  const emaSlowSeries = ema(closes, params.emaSlow);
  const atrValue = last(atr(candles, params.atrPeriod));
  const rsiValue = last(rsi(closes, params.rsiPeriod));
  const st = last(
    supertrend(candles, params.supertrendPeriod, params.supertrendMultiplier),
  );
  const price = last(closes);

  const stopDistancePct =
    atrValue !== null && price !== null && price > 0
      ? ((params.atrStopMultiplier * atrValue) / price) * 100
      : null;

  return {
    emaFast: last(emaFastSeries),
    emaSlow: last(emaSlowSeries),
    rsi: rsiValue,
    atr: atrValue,
    supertrend: st?.value ?? null,
    supertrendDirection: st?.direction ?? null,
    stopDistancePct,
    volatilityOk:
      stopDistancePct !== null && stopDistancePct >= params.minStopDistancePct,
    crossedUp: crossedAbove(emaFastSeries, emaSlowSeries),
  };
}

// ─── Entry decision ───────────────────────────────────────

/**
 * Enter long when the higher-timeframe regime allows it, volatility clears
 * the fee floor, and the fast EMA crossed above the slow EMA on the last
 * closed entry-timeframe candle.
 */
export function shouldEnter(
  regime: RegimeSnapshot,
  entry: EntrySnapshot,
): boolean {
  return regime.ok && entry.volatilityOk && entry.crossedUp;
}

// ─── Exit decision ────────────────────────────────────────

export type ExitDecision = {
  type: Exclude<StrategySignalType, 'entry'>;
  /** Fraction of the current position to sell (0..1]. */
  fraction: number;
  reason: string;
  /** New stop to set when the decision is a partial (breakeven move). */
  newStop?: number;
};

/**
 * Evaluate exits for an open long position, in priority order:
 *   1. stop-loss / trailing stop hit (checked against the live price)
 *   2. partial take-profit at +partialTakeProfitR
 *   3. regime breakdown (trend flip or ADX collapse)
 *   4. time stop (position going nowhere)
 */
export function decideExit(
  position: StrategyPosition,
  price: number,
  regime: RegimeSnapshot,
  params: StrategyParams,
  candleTimestamp: number,
): ExitDecision | null {
  if (price <= position.stop) {
    return {
      type: 'exit_stop',
      fraction: 1,
      reason: `price ${price} hit stop ${round(position.stop)}`,
    };
  }

  const r = unrealizedR(position, price);

  if (
    !position.partialDone &&
    params.partialTakeProfitPct > 0 &&
    r !== null &&
    r >= params.partialTakeProfitR
  ) {
    return {
      type: 'partial_take_profit',
      fraction: Math.min(params.partialTakeProfitPct / 100, 1),
      reason: `+${round(r)}R reached — taking ${params.partialTakeProfitPct}% off, stop to breakeven`,
      newStop: position.entryPrice,
    };
  }

  const trendDown =
    regime.emaFast !== null &&
    regime.emaSlow !== null &&
    regime.emaFast < regime.emaSlow;
  const adxCollapsed = regime.adx !== null && regime.adx < params.adxExitMin;
  if (trendDown || adxCollapsed) {
    return {
      type: 'exit_regime',
      fraction: 1,
      reason: trendDown
        ? 'regime flip: EMA fast below EMA slow on regime timeframe'
        : `ADX ${round(regime.adx!)} below exit threshold ${params.adxExitMin}`,
    };
  }

  const elapsed = candlesSinceEntry(position, candleTimestamp, params);
  if (
    elapsed >= params.timeStopCandles &&
    r !== null &&
    r < params.timeStopMinR
  ) {
    return {
      type: 'exit_time',
      fraction: 1,
      reason: `flat for ${elapsed} candles (${round(r)}R < ${params.timeStopMinR}R)`,
    };
  }

  return null;
}

/**
 * Trailing stop: ratchet up only, never down.
 * Uses the Supertrend line while it is in an uptrend below price.
 */
export function computeTrailingStop(
  position: StrategyPosition,
  entry: EntrySnapshot,
  price: number,
): number {
  let stop = position.stop;
  if (
    entry.supertrendDirection === 'up' &&
    entry.supertrend !== null &&
    entry.supertrend > stop &&
    entry.supertrend < price
  ) {
    stop = entry.supertrend;
  }
  return stop;
}

// ─── Sizing / math helpers ────────────────────────────────

/**
 * Fixed-fractional sizing: risk `riskPerTradePct` of equity over the
 * distance to the stop, capped by `maxPositionQuote` notional and by equity.
 */
export function positionSize(
  equityQuote: number,
  price: number,
  stop: number,
  params: StrategyParams,
): number {
  const riskPerUnit = price - stop;
  if (riskPerUnit <= 0 || price <= 0 || equityQuote <= 0) return 0;

  const riskQuote = (equityQuote * params.riskPerTradePct) / 100;
  let quantity = riskQuote / riskPerUnit;

  const maxNotional = Math.min(params.maxPositionQuote, equityQuote * 0.95);
  if (quantity * price > maxNotional) {
    quantity = maxNotional / price;
  }
  return quantity;
}

export function unrealizedR(
  position: StrategyPosition,
  price: number,
): number | null {
  if (position.riskPerUnit <= 0) return null;
  return (price - position.entryPrice) / position.riskPerUnit;
}

export function candlesSinceEntry(
  position: StrategyPosition,
  candleTimestamp: number,
  params: StrategyParams,
): number {
  const tfMs = timeframeToMs(params.entryTimeframe);
  if (tfMs <= 0) return 0;
  return Math.max(
    0,
    Math.floor((candleTimestamp - position.entryCandleTimestamp) / tfMs),
  );
}

export function timeframeToMs(timeframe: string): number {
  const match = timeframe.match(/^(\d+)([smhdw])$/);
  if (!match) return 0;
  const value = parseInt(match[1], 10);
  const unit = {
    s: 1_000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
    w: 604_800_000,
  }[match[2] as 's' | 'm' | 'h' | 'd' | 'w'];
  return value * unit;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
