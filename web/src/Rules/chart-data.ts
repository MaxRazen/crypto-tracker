import type { LineData, UTCTimestamp } from 'lightweight-charts';

export const TIMEFRAME_SECONDS: Record<string, number> = {
  '1m': 60,
  '3m': 180,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
};

export type Bar = { time: UTCTimestamp; open: number; high: number; low: number; close: number };

/**
 * Start of the bar containing `ms`, in chart seconds. The library only renders UTC, so
 * intraday bars are shifted to local time. The shift is one constant offset because a
 * per-date one would repeat an hour at DST changes, and the library rejects duplicates.
 */
export function barTime(
  ms: number,
  timeframe: string,
  offsetMinutes = new Date().getTimezoneOffset(),
): UTCTimestamp {
  const size = TIMEFRAME_SECONDS[timeframe];
  const start = Math.floor(ms / 1000 / size) * size;
  return (size < 86400 ? start - offsetMinutes * 60 : start) as UTCTimestamp;
}

/** The last bar with a live price applied, or a new bar once its period is over. */
export function applyPrice(last: Bar, price: number, time: UTCTimestamp): Bar {
  if (time > last.time) return { time, open: price, high: price, low: price, close: price };
  return {
    ...last,
    high: Math.max(last.high, price),
    low: Math.min(last.low, price),
    close: price,
  };
}

export function sma(bars: Bar[], period: number): LineData<UTCTimestamp>[] {
  const out: LineData<UTCTimestamp>[] = [];
  let sum = 0;
  bars.forEach((bar, i) => {
    sum += bar.close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= period - 1) out.push({ time: bar.time, value: sum / period });
  });
  return out;
}
