export interface Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed: boolean;
}

export interface KlineEvent {
  wsSymbol: string;
  timeframe: string;
  candle: Candle;
}

export interface SubscriptionInfo {
  pair: string;
  wsSymbol: string;
  ccxtSymbol: string;
  timeframes: Set<string>;
  requiredCandles: Map<string, number>;
}

export interface ParsedIndicator {
  name: string;
  params: Record<string, number>;
}

/** Maps our lowercase indicator names to TA-Lib function names. */
export const TALIB_NAME_MAP: Record<string, string> = {
  sma: 'SMA',
  ma: 'SMA',
  ema: 'EMA',
  rsi: 'RSI',
  wma: 'WMA',
  dema: 'DEMA',
  tema: 'TEMA',
  trima: 'TRIMA',
  kama: 'KAMA',
};

/** True for name(period) with a known name, e.g. 'rsi(14)'. */
export function isIndicatorType(type: unknown): type is string {
  const match = /^(\w+)\((\d+)\)$/.exec(String(type ?? ''));
  return (
    !!match && match[1].toLowerCase() in TALIB_NAME_MAP && Number(match[2]) >= 2
  );
}

/** Binance kline intervals. */
export const TIMEFRAMES = [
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
  '1M',
];

/**
 * Convert rule pair format to Binance WS symbol.
 * 'BTC-USDT' -> 'btcusdt'
 */
export function pairToWsSymbol(pair: string): string {
  return pair.replace(/[-\/]/g, '').toLowerCase();
}

/**
 * Convert rule pair format to CCXT symbol.
 * 'BTC-USDT' -> 'BTC/USDT'
 */
export function pairToCcxtSymbol(pair: string): string {
  return pair.replace('-', '/');
}

/**
 * Build a Binance kline stream name.
 * ('btcusdt', '1m') -> 'btcusdt@kline_1m'
 */
export function buildKlineStreamName(
  wsSymbol: string,
  timeframe: string,
): string {
  return `${wsSymbol}@kline_${timeframe}`;
}
