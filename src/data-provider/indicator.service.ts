import { Injectable, Logger } from '@nestjs/common';
import talib from 'talib';
import { Candle, ParsedIndicator, TALIB_NAME_MAP } from './data-provider.types';

/**
 * IndicatorService calculates technical indicators from candle data
 * using TA-Lib (native C++ bindings).
 *
 * To add a new indicator:
 *   1. Add an entry to TALIB_NAME_MAP (data-provider.types.ts).
 *   2. If the indicator needs custom params, extend executeTalib().
 */
@Injectable()
export class IndicatorService {
  private readonly logger = new Logger(IndicatorService.name);

  /**
   * Parse an activator type string into a structured indicator descriptor.
   *
   * Examples:
   *   'price'    -> { name: 'price', params: {} }
   *   'sma(25)'  -> { name: 'sma', params: { period: 25 } }
   *   'ma(50)'   -> { name: 'ma',  params: { period: 50 } }
   *   'rsi(14)'  -> { name: 'rsi', params: { period: 14 } }
   */
  parseActivatorType(type: string): ParsedIndicator {
    if (type === 'price') {
      return { name: 'price', params: {} };
    }

    const match = type.match(/^(\w+)\((\d+)\)$/);
    if (match) {
      return {
        name: match[1].toLowerCase(),
        params: { period: parseInt(match[2], 10) },
      };
    }

    return { name: type.toLowerCase(), params: {} };
  }

  /**
   * Determine how many closed candles are needed for a given activator type.
   * Adds a buffer over the bare minimum so TA-Lib has warm-up room.
   */
  getRequiredCandleCount(type: string): number {
    const { name, params } = this.parseActivatorType(type);
    if (name === 'price') return 0;

    const period = params.period || 14;
    return period + 10;
  }

  /**
   * Calculate an indicator value from closed candles.
   * Returns the most recent computed value, or null if insufficient data.
   */
  calculate(type: string, candles: Candle[]): number | null {
    return this.calculateSeries(type, candles).at(-1) ?? null;
  }

  /**
   * All computed values, oldest first. Shorter than the input by the
   * indicator's warm-up: the last value belongs to the last candle.
   */
  calculateSeries(type: string, candles: Candle[]): number[] {
    const { name, params } = this.parseActivatorType(type);
    if (name === 'price') return [];

    const talibName = TALIB_NAME_MAP[name];
    if (!talibName) {
      this.logger.warn(`Unknown indicator: ${name}`);
      return [];
    }

    const closes = candles.map((c) => c.close);
    if (closes.length === 0) return [];

    try {
      return this.executeTalib(talibName, closes, params);
    } catch (err) {
      this.logger.warn(`Failed to calculate ${type}: ${err.message}`);
      return [];
    }
  }

  /**
   * Execute a TA-Lib function and return its output values.
   */
  private executeTalib(
    talibName: string,
    prices: number[],
    params: Record<string, number>,
  ): number[] {
    const execParams: Record<string, any> = {
      name: talibName,
      startIdx: 0,
      endIdx: prices.length - 1,
      inReal: prices,
    };

    if (params.period !== undefined) {
      execParams.optInTimePeriod = params.period;
    }

    const result = talib.execute(execParams);
    return result?.result?.outReal ?? [];
  }
}
