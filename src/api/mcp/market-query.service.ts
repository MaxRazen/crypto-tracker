import { BadRequestException, Injectable } from '@nestjs/common';
import { ExchangeService } from '../../exchange/exchange.service';
import { IndicatorService } from '../../data-provider/indicator.service';
import {
  Candle,
  TIMEFRAMES,
  pairToCcxtSymbol,
} from '../../data-provider/data-provider.types';
import { RuleActivator } from '../../rule/rule.types';

const TTL_MS = 10_000;
const CANDLES = 500;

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
