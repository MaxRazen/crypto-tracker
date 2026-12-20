import * as fs from 'node:fs';
import * as path from 'node:path';
import { binance } from 'ccxt';
import {
  Candle,
  pairToCcxtSymbol,
} from '../../data-provider/data-provider.types';
import { timeframeToMs } from '../strategy-logic';

/** Minimal surface of the ccxt exchange the service needs (stubbed in tests). */
export type OhlcvSource = {
  fetchOHLCV(
    symbol: string,
    timeframe?: string,
    since?: number,
    limit?: number,
  ): Promise<number[][]>;
};

/**
 * Fetches historical klines for backtesting via CCXT (public endpoints, no
 * API keys needed) and caches them as JSON under `.data/backtest/`.
 *
 * One cache file per pair+timeframe holding a single contiguous, sorted
 * range of closed candles; requests extend the cached range at either end,
 * so repeated runs only fetch what is missing.
 */
export class BacktestDataService {
  private readonly PAGE_LIMIT = 1000; // Binance kline cap per request

  constructor(
    private readonly cacheDir: string = '.data/backtest',
    private readonly exchange: OhlcvSource = new binance({
      enableRateLimit: true,
    }),
    private readonly log: (msg: string) => void = (msg) =>
      console.log(`[data] ${msg}`),
  ) {}

  /**
   * Closed candles for `pair`/`timeframe` covering [from, to], sorted
   * oldest-first. Bounds are aligned to candle opens; candles that are not
   * yet closed are never returned.
   */
  async getCandles(
    pair: string,
    timeframe: string,
    from: number,
    to: number,
  ): Promise<Candle[]> {
    const tfMs = timeframeToMs(timeframe);
    if (tfMs <= 0) throw new Error(`Invalid timeframe: ${timeframe}`);

    const lastClosedOpen = Math.floor(Date.now() / tfMs) * tfMs - tfMs;
    const fromTs = Math.floor(from / tfMs) * tfMs;
    const toTs = Math.min(Math.floor(to / tfMs) * tfMs, lastClosedOpen);
    if (toTs < fromTs) return [];

    let candles = this.loadCache(pair, timeframe);
    let fetchedAny = false;

    if (candles.length === 0) {
      candles = await this.fetchRange(pair, timeframe, fromTs, toTs);
      fetchedAny = candles.length > 0;
    } else {
      const first = candles[0].timestamp;
      const last = candles[candles.length - 1].timestamp;
      if (fromTs < first) {
        const head = await this.fetchRange(
          pair,
          timeframe,
          fromTs,
          first - tfMs,
        );
        if (head.length > 0) {
          candles = mergeCandles(head, candles);
          fetchedAny = true;
        }
      }
      if (toTs > last) {
        const tail = await this.fetchRange(pair, timeframe, last + tfMs, toTs);
        if (tail.length > 0) {
          candles = mergeCandles(candles, tail);
          fetchedAny = true;
        }
      }
    }

    if (fetchedAny) this.saveCache(pair, timeframe, candles);

    return candles.filter((c) => c.timestamp >= fromTs && c.timestamp <= toTs);
  }

  private async fetchRange(
    pair: string,
    timeframe: string,
    from: number,
    to: number,
  ): Promise<Candle[]> {
    const symbol = pairToCcxtSymbol(pair);
    const tfMs = timeframeToMs(timeframe);
    const expected = Math.floor((to - from) / tfMs) + 1;
    this.log(
      `fetching ${symbol} ${timeframe} ${iso(from)} → ${iso(to)} (~${expected} candles)`,
    );

    const out: Candle[] = [];
    let since = from;
    while (since <= to) {
      const batch = await this.exchange.fetchOHLCV(
        symbol,
        timeframe,
        since,
        this.PAGE_LIMIT,
      );
      if (!batch || batch.length === 0) break;

      for (const row of batch) {
        if (row[0] >= from && row[0] <= to) {
          out.push({
            timestamp: row[0],
            open: row[1],
            high: row[2],
            low: row[3],
            close: row[4],
            volume: row[5],
            isClosed: true,
          });
        }
      }

      const next = batch[batch.length - 1][0] + tfMs;
      if (next <= since) break; // no forward progress — avoid an infinite loop
      since = next;

      if (out.length > 0 && out.length % 10_000 < this.PAGE_LIMIT) {
        this.log(`  … ${out.length}/${expected}`);
      }
    }

    this.log(`  fetched ${out.length} candles`);
    return out;
  }

  // ─── cache ───────────────────────────────────────────────

  private cacheFile(pair: string, timeframe: string): string {
    return path.join(this.cacheDir, `${pair}-${timeframe}.json`);
  }

  private loadCache(pair: string, timeframe: string): Candle[] {
    const file = this.cacheFile(pair, timeframe);
    try {
      if (!fs.existsSync(file)) return [];
      const candles = JSON.parse(fs.readFileSync(file, 'utf8')) as Candle[];
      return Array.isArray(candles) ? candles : [];
    } catch (err) {
      this.log(`cache read failed for ${file}: ${err.message} — refetching`);
      return [];
    }
  }

  private saveCache(pair: string, timeframe: string, candles: Candle[]): void {
    const file = this.cacheFile(pair, timeframe);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(candles));
    this.log(`cached ${candles.length} candles → ${file}`);
  }
}

function mergeCandles(a: Candle[], b: Candle[]): Candle[] {
  const byTs = new Map<number, Candle>();
  for (const c of [...a, ...b]) byTs.set(c.timestamp, c);
  return [...byTs.values()].sort((x, y) => x.timestamp - y.timestamp);
}

function iso(ts: number): string {
  return new Date(ts).toISOString().slice(0, 16);
}
