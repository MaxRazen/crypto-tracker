// ─── Strategy Parameters ──────────────────────────────────

export type StrategyMode = 'signal' | 'auto';

/**
 * Multi-timeframe trend-pullback strategy parameters.
 * Regime is decided on the higher timeframe, entries/exits on the lower one.
 * See strategy-analysis.md for the rationale behind each default.
 */
export type StrategyParams = {
  /** Higher timeframe used for the regime filter (trend direction/strength). */
  regimeTimeframe: string;
  /** Lower timeframe used for entry triggers and exit management. */
  entryTimeframe: string;

  // Regime filter (higher timeframe)
  emaRegimeFast: number;
  emaRegimeSlow: number;
  adxPeriod: number;
  adxEntryMin: number;
  adxExitMin: number;
  rsiPeriod: number;

  // Entry trigger (lower timeframe)
  emaFast: number;
  emaSlow: number;

  // Volatility / risk
  atrPeriod: number;
  atrStopMultiplier: number;
  /** Volatility floor: minimum stop distance (atrStopMultiplier × ATR) as % of price. Filters low-vol chop where fees eat the edge. */
  minStopDistancePct: number;

  // Trailing exit
  supertrendPeriod: number;
  supertrendMultiplier: number;

  // Position sizing
  /** % of quote balance risked per trade (distance to stop). */
  riskPerTradePct: number;
  /** Hard cap on position size in quote currency. Also used as virtual equity in signal mode / when balance is unavailable. */
  maxPositionQuote: number;

  // Profit taking / time stop
  partialTakeProfitR: number;
  /** % of the position sold at the partial take-profit level. */
  partialTakeProfitPct: number;
  /** Exit if the position is below timeStopMinR after this many entry-timeframe candles. */
  timeStopCandles: number;
  timeStopMinR: number;
};

export const DEFAULT_STRATEGY_PARAMS: StrategyParams = {
  regimeTimeframe: '1h',
  entryTimeframe: '15m',
  emaRegimeFast: 50,
  emaRegimeSlow: 200,
  adxPeriod: 14,
  adxEntryMin: 22,
  adxExitMin: 18,
  rsiPeriod: 14,
  emaFast: 9,
  emaSlow: 21,
  atrPeriod: 14,
  atrStopMultiplier: 2,
  minStopDistancePct: 0.8,
  supertrendPeriod: 10,
  supertrendMultiplier: 3,
  riskPerTradePct: 1,
  maxPositionQuote: 1000,
  partialTakeProfitR: 1.5,
  partialTakeProfitPct: 50,
  timeStopCandles: 48,
  timeStopMinR: 0.5,
};

// ─── Strategy State ───────────────────────────────────────

export type StrategyPosition = {
  entryPrice: number;
  /** Remaining base-asset quantity. */
  quantity: number;
  initialQuantity: number;
  initialStop: number;
  /** Current effective stop (max of initial stop, breakeven, trailing). */
  stop: number;
  /** entryPrice - initialStop; 1R in price terms. */
  riskPerUnit: number;
  partialDone: boolean;
  entryTimestamp: number;
  /** Open timestamp of the entry-timeframe candle the entry happened on. */
  entryCandleTimestamp: number;
  /** True when the position was opened in signal mode (no real order). */
  virtual: boolean;
};

export type StrategyState = {
  status: 'flat' | 'long';
  position: StrategyPosition | null;
};

export const INITIAL_STRATEGY_STATE: StrategyState = {
  status: 'flat',
  position: null,
};

// ─── Config (persisted) ───────────────────────────────────

export type StrategyConfig = {
  pair: string;
  enabled: boolean;
  mode: StrategyMode;
  params: StrategyParams;
  state: StrategyState;
};

// ─── Signals ──────────────────────────────────────────────

export type StrategySignalType =
  | 'entry'
  | 'exit_stop'
  | 'partial_take_profit'
  | 'exit_regime'
  | 'exit_time';

export type StrategySignal = {
  pair: string;
  type: StrategySignalType;
  side: 'buy' | 'sell';
  price: number;
  quantity: number;
  reason: string;
  mode: StrategyMode;
  /** False when the signal did not produce a real order (signal mode). */
  executed: boolean;
  timestamp: number;
};

// ─── Snapshots (for UI) ───────────────────────────────────

export type RegimeSnapshot = {
  emaFast: number | null;
  emaSlow: number | null;
  adx: number | null;
  rsi: number | null;
  trendUp: boolean;
  trending: boolean;
  momentumOk: boolean;
  ok: boolean;
};

export type EntrySnapshot = {
  emaFast: number | null;
  emaSlow: number | null;
  rsi: number | null;
  atr: number | null;
  supertrend: number | null;
  supertrendDirection: 'up' | 'down' | null;
  /** atrStopMultiplier × ATR as % of price. */
  stopDistancePct: number | null;
  volatilityOk: boolean;
  /** EMA fast crossed above EMA slow on the last closed candle. */
  crossedUp: boolean;
};

export type StrategySnapshot = {
  pair: string;
  enabled: boolean;
  mode: StrategyMode;
  params: StrategyParams;
  price: number | null;
  regime: RegimeSnapshot | null;
  entry: EntrySnapshot | null;
  state: StrategyState;
  unrealizedR: number | null;
  unrealizedPnlPct: number | null;
  signals: StrategySignal[];
  updatedAt: number;
};
