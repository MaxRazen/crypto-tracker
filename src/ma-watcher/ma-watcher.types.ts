// ─── MA Watcher (triple moving-average cross monitor) ─────
//
// Watches SMA(a), SMA(b), SMA(c) — Binance-chart style MA(7,25,99) — per
// pair across several timeframes. Cell state per timeframe:
//   red    : a <  b
//   green  : a >= b            (bullish)
//   strong : a >= b && b >= c  (established trend)
//
// Cross events (detected on closed candles only):
//   bullish : a crosses above b            → optional buy-rule activation
//   strong  : b crosses above c while a>b  → optional strong-buy-rule activation
//   bearish : b crosses back above a       → optional sell-rule activation
//
// Rule activation is delegated to the existing rule engine: the watcher
// re-activates a pre-made one-shot rule; the rule owns the order details.
// Only crossings on `actionTimeframe` activate rules; other timeframes are
// informational. A cross type with no linked rule is signal-only.

export type MaCrossType = 'bullish' | 'strong' | 'bearish';

export type MaCellState = 'red' | 'green' | 'strong' | 'unknown';

export type MaWatcherConfig = {
  pair: string;
  enabled: boolean;
  /** SMA periods [a, b, c], fastest first. */
  periods: [number, number, number];
  /** Timeframes to compute and display. */
  timeframes: string[];
  /** The single timeframe whose crossings may activate rules. */
  actionTimeframe: string;
  /** Rule activated on a×b cross-up (null = signal only). */
  buyRuleUid: string | null;
  /** Rule activated on b×c cross-up while a>b (null = signal only). */
  strongBuyRuleUid: string | null;
  /** Rule activated when b crosses back above a (null = signal only). */
  sellRuleUid: string | null;
};

export const DEFAULT_MA_PERIODS: [number, number, number] = [7, 25, 99];
export const DEFAULT_MA_TIMEFRAMES = ['5m', '15m', '1h'];

/** Binance kline intervals (an unknown one is silently ignored by the WS). */
export const MA_SUPPORTED_TIMEFRAMES = [
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
];

export type MaCross = {
  type: MaCrossType;
  price: number;
  timestamp: number;
};

export type MaTimeframeState = {
  timeframe: string;
  /** Latest SMA values [a, b, c] from closed candles. */
  ma: [number | null, number | null, number | null];
  state: MaCellState;
  lastCross: MaCross | null;
};

export type MaCrossSignal = {
  pair: string;
  timeframe: string;
  type: MaCrossType;
  side: 'buy' | 'sell';
  price: number;
  /** True when the cross happened on the action timeframe. */
  actionable: boolean;
  /** Rule the watcher tried to activate (null = signal only). */
  ruleUid: string | null;
  /** True when the linked rule was successfully activated. */
  activated: boolean;
  timestamp: number;
};

export type MaWatcherSnapshot = {
  pair: string;
  enabled: boolean;
  periods: [number, number, number];
  timeframes: string[];
  actionTimeframe: string;
  buyRuleUid: string | null;
  strongBuyRuleUid: string | null;
  sellRuleUid: string | null;
  price: number | null;
  states: MaTimeframeState[];
  signals: MaCrossSignal[];
  updatedAt: number;
};
