import { BadRequestException, Injectable } from '@nestjs/common';
import { ExchangeService } from '../../exchange/exchange.service';
import { IndicatorService } from '../../data-provider/indicator.service';
import {
  Candle,
  TALIB_NAME_MAP,
  TIMEFRAMES,
  isIndicatorType,
  pairToCcxtSymbol,
} from '../../data-provider/data-provider.types';
import { RuleActivator } from '../../rule/rule.types';

const TTL_MS = 10_000;
// Binance's maximum per request: leaves warm-up room for long indicator periods
const CANDLES = 1000;

/**
 * Read-only market data for the agent, straight from the real market's REST API
 * (like the rule engine, also on testnet) with a short cache. Independent of the engines' WebSocket buffers, so it
 * works for any pair, not only those with active rules.
 */
@Injectable()
export class MarketQueryService {
  private cache = new Map<string, { at: number; value: Promise<any> }>();

  constructor(
    private readonly exchangeService: ExchangeService,
    private readonly indicatorService: IndicatorService,
  ) {}

  private cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    const value = load().catch((err) => {
      this.cache.delete(key); // do not cache failures
      throw err;
    });
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  private symbol(pair: string): string {
    if (typeof pair !== 'string' || !/^[A-Z0-9]+-[A-Z0-9]+$/.test(pair)) {
      throw new BadRequestException(
        `pair must look like BASE-QUOTE, e.g. BTC-USDT (got ${JSON.stringify(pair)})`,
      );
    }
    return pairToCcxtSymbol(pair);
  }

  ticker(pair: string) {
    const symbol = this.symbol(pair);
    return this.cached(`ticker:${symbol}`, () =>
      this.exchangeService.market.fetchTicker(symbol),
    );
  }

  /** Oldest first; the last candle is usually still forming (isClosed: false). */
  candles(pair: string, timeframe: string): Promise<Candle[]> {
    const symbol = this.symbol(pair);
    if (!TIMEFRAMES.includes(timeframe)) {
      throw new BadRequestException(
        `timeframe must be one of ${TIMEFRAMES.join(', ')}`,
      );
    }
    return this.cached(`candles:${symbol}:${timeframe}`, async () => {
      const exchange = this.exchangeService.market;
      const rows = await exchange.fetchOHLCV(
        symbol,
        timeframe,
        undefined,
        CANDLES,
      );
      const tfMs = exchange.parseTimeframe(timeframe) * 1000;
      return rows.map((r) => ({
        timestamp: r[0],
        open: r[1],
        high: r[2],
        low: r[3],
        close: r[4],
        volume: r[5],
        isClosed: r[0] + tfMs <= Date.now(),
      }));
    });
  }

  /** Current value of an activator type ('price', 'rsi(14)', …), as the rule engine would compute it. */
  async indicator(
    pair: string,
    type: string,
    timeframe: string,
  ): Promise<number | null> {
    if (type === 'price') return (await this.ticker(pair)).last ?? null;
    const candles = await this.candles(pair, timeframe);
    return this.indicatorService.calculate(
      type,
      candles.filter((c) => c.isClosed),
    );
  }

  /**
   * One row per closed candle, oldest first: [timestamp, ...value of each type].
   * null where there is not enough history for the indicator.
   */
  async indicatorSeries(
    pair: string,
    types: string[],
    timeframe: string,
  ): Promise<(number | null)[][]> {
    const unknown = types.filter((t) => !isIndicatorType(t));
    if (unknown.length) {
      throw new BadRequestException(
        `indicator must be name(period) with name in ${Object.keys(TALIB_NAME_MAP).join(', ')} and period at least 2, e.g. sma(25) (got ${JSON.stringify(unknown)})`,
      );
    }
    const candles = (await this.candles(pair, timeframe)).filter(
      (c) => c.isClosed,
    );
    const series = types.map((t) =>
      this.indicatorService.calculateSeries(t, candles),
    );
    return candles.map((c, i) => [
      c.timestamp,
      ...series.map((s) => s[i - (candles.length - s.length)] ?? null),
    ]);
  }

  /** Would each activator match right now? */
  evaluate(pair: string, activators: RuleActivator[]) {
    return Promise.all(
      activators.map(async (a) => {
        const value = await this.indicator(pair, a.type, a.timeframe);
        const target = parseFloat(a.value);
        return {
          type: a.type,
          timeframe: a.timeframe,
          side: a.side,
          target,
          value,
          matched:
            value !== null &&
            (a.side === 'lte' ? value <= target : value >= target),
        };
      }),
    );
  }
}
