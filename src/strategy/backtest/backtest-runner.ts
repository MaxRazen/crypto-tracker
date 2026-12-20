import { Candle } from '../../data-provider/data-provider.types';
import {
  computeEntry,
  computeRegime,
  computeTrailingStop,
  decideExit,
  positionSize,
  shouldEnter,
  timeframeToMs,
} from '../strategy-logic';
import { StrategyPosition, StrategySignalType } from '../strategy.types';
import { computeMetrics } from './backtest-report';
import {
  BacktestExitType,
  BacktestFill,
  BacktestResult,
  BacktestRunInput,
  BacktestTrade,
  EquityPoint,
} from './backtest.types';

/**
 * Replays historical candles through the exact decision functions the live
 * engine uses (strategy-logic.ts) — no strategy reimplementation, so backtest
 * and live behavior cannot drift.
 *
 * Fidelity notes vs the live engine:
 * - Rolling candle windows are capped at 500 candles, matching
 *   MarketDataService.MAX_BUFFER_SIZE, so indicator values see the same
 *   history live code would.
 * - Regime candles count as closed once their close time is <= the close
 *   time of the entry candle being evaluated (live filters on isClosed).
 * - Entries fill at the close of the signal candle plus slippage (live sends
 *   a market order on the tick that closes the candle).
 * - Intra-candle stop model: if a candle's low touches the stop, the exit
 *   fills at the stop level — or at the open when the candle gapped below it
 *   (conservative "worst of stop/open") — minus slippage. When both the stop
 *   and the partial take-profit level are hit inside one candle, the stop wins.
 * - Partial take-profit fills at the target level when the candle's high
 *   reaches it.
 * - Regime and time exits are evaluated on candle closes only (live checks
 *   every tick); granularity is one entry-timeframe candle.
 */
export class BacktestRunner {
  /** Mirrors MarketDataService.MAX_BUFFER_SIZE. */
  private readonly WINDOW = 500;

  run(input: BacktestRunInput): BacktestResult {
    const { pair, params, costs, initialEquity } = input;
    const tfMs = timeframeToMs(params.entryTimeframe);
    const regimeTfMs = timeframeToMs(params.regimeTimeframe);
    if (tfMs <= 0 || regimeTfMs <= 0) {
      throw new Error(
        `Invalid timeframes: ${params.regimeTimeframe}/${params.entryTimeframe}`,
      );
    }

    let cash = initialEquity;
    let position: StrategyPosition | null = null;
    let openFills: BacktestFill[] = [];

    const trades: BacktestTrade[] = [];
    const equityCurve: EquityPoint[] = [];
    let firstPrice: number | null = null;
    let lastPrice: number | null = null;
    let lastCandle: Candle | null = null;
    let regimeIdx = 0;

    const fill = (
      side: 'buy' | 'sell',
      type: StrategySignalType,
      price: number,
      quantity: number,
      timestamp: number,
      reason: string,
    ): BacktestFill => {
      const slip = costs.slippagePct / 100;
      const fillPrice =
        side === 'buy' ? price * (1 + slip) : price * (1 - slip);
      const notional = quantity * fillPrice;
      const fee = notional * (costs.feePct / 100);
      cash += side === 'buy' ? -(notional + fee) : notional - fee;
      const f: BacktestFill = {
        timestamp,
        side,
        type,
        price,
        fillPrice,
        quantity,
        fee,
        reason,
      };
      openFills.push(f);
      return f;
    };

    const closeTrade = (
      exitType: BacktestExitType,
      exitCandleTs: number,
    ): void => {
      if (!position) return;
      const buys = openFills.filter((f) => f.side === 'buy');
      const sells = openFills.filter((f) => f.side === 'sell');
      const buyCost = sum(buys.map((f) => f.quantity * f.fillPrice));
      const sellProceeds = sum(sells.map((f) => f.quantity * f.fillPrice));
      const soldQty = sum(sells.map((f) => f.quantity));
      const fees = sum(openFills.map((f) => f.fee));
      const grossPnl = sellProceeds - buyCost;
      const netPnl = grossPnl - fees;
      const riskQuote = position.riskPerUnit * position.initialQuantity;

      trades.push({
        pair,
        entryTime: position.entryTimestamp,
        exitTime: exitCandleTs + tfMs,
        entryPrice: position.entryPrice,
        entryFillPrice: buys[0]?.fillPrice ?? position.entryPrice,
        exitPrice: soldQty > 0 ? sellProceeds / soldQty : 0,
        quantity: position.initialQuantity,
        riskPerUnit: position.riskPerUnit,
        initialStop: position.initialStop,
        grossPnl,
        fees,
        netPnl,
        rMultiple: riskQuote > 0 ? netPnl / riskQuote : 0,
        exitType,
        tookPartial: position.partialDone,
        holdingCandles: Math.max(
          0,
          Math.round((exitCandleTs - position.entryCandleTimestamp) / tfMs),
        ),
        fills: openFills,
      });
      position = null;
      openFills = [];
    };

    for (let i = 0; i < input.entryCandles.length; i++) {
      const candle = input.entryCandles[i];
      const closeTime = candle.timestamp + tfMs;
      if (closeTime > input.to) break;

      // Regime candles closed by the time this entry candle closes
      while (
        regimeIdx < input.regimeCandles.length &&
        input.regimeCandles[regimeIdx].timestamp + regimeTfMs <= closeTime
      ) {
        regimeIdx++;
      }

      if (candle.timestamp < input.from) continue; // warm-up only

      const regimeWindow = input.regimeCandles.slice(
        Math.max(0, regimeIdx - this.WINDOW),
        regimeIdx,
      );
      const entryWindow = input.entryCandles.slice(
        Math.max(0, i + 1 - this.WINDOW),
        i + 1,
      );
      if (regimeWindow.length === 0) continue;

      firstPrice = firstPrice ?? candle.close;
      lastPrice = candle.close;
      lastCandle = candle;

      const regime = computeRegime(regimeWindow, params);
      const entry = computeEntry(entryWindow, params);

      if (position) {
        // 1. Intra-candle stop — checked first, against the stop as it stood
        //    when the candle opened (loss prevention wins ties with the target)
        if (candle.low <= position.stop) {
          const level = Math.min(position.stop, candle.open);
          const decision = decideExit(
            position,
            level,
            regime,
            params,
            candle.timestamp,
          );
          if (decision && decision.fraction >= 1) {
            fill(
              'sell',
              decision.type,
              level,
              position.quantity,
              closeTime,
              decision.reason,
            );
            closeTrade(decision.type as BacktestExitType, candle.timestamp);
          }
        } else if (!position.partialDone && params.partialTakeProfitPct > 0) {
          // 2. Intra-candle partial take-profit at the target level
          const target =
            position.entryPrice +
            params.partialTakeProfitR * position.riskPerUnit;
          if (candle.high >= target) {
            const decision = decideExit(
              position,
              target,
              regime,
              params,
              candle.timestamp,
            );
            if (decision?.type === 'partial_take_profit') {
              const quantity = position.quantity * decision.fraction;
              fill(
                'sell',
                decision.type,
                target,
                quantity,
                closeTime,
                decision.reason,
              );
              if (decision.fraction < 1) {
                position.quantity -= quantity;
                position.partialDone = true;
                if (
                  decision.newStop !== undefined &&
                  decision.newStop > position.stop
                ) {
                  position.stop = decision.newStop;
                }
              } else {
                position.partialDone = true;
                closeTrade(decision.type, candle.timestamp);
              }
            }
          }
        }

        // 3. Candle close: ratchet the trailing stop, then close-price exits
        //    (regime flip, ADX collapse, time stop)
        if (position) {
          const newStop = computeTrailingStop(position, entry, candle.close);
          if (newStop > position.stop) position.stop = newStop;

          const decision = decideExit(
            position,
            candle.close,
            regime,
            params,
            candle.timestamp,
          );
          if (decision && decision.fraction >= 1) {
            fill(
              'sell',
              decision.type,
              candle.close,
              position.quantity,
              closeTime,
              decision.reason,
            );
            closeTrade(decision.type as BacktestExitType, candle.timestamp);
          }
        }
      }

      // Entry on the closed candle (also allowed right after an intra-candle
      // exit, matching live tick behavior)
      if (!position && shouldEnter(regime, entry) && entry.atr !== null) {
        const price = candle.close;
        const stop = price - params.atrStopMultiplier * entry.atr;
        const quantity = positionSize(cash, price, stop, params);
        if (quantity > 0) {
          fill(
            'buy',
            'entry',
            price,
            quantity,
            closeTime,
            `regime ok + EMA${params.emaFast}/${params.emaSlow} cross up, stop ${stop.toFixed(6)}`,
          );
          position = {
            entryPrice: price,
            quantity,
            initialQuantity: quantity,
            initialStop: stop,
            stop,
            riskPerUnit: price - stop,
            partialDone: false,
            entryTimestamp: closeTime,
            entryCandleTimestamp: candle.timestamp,
            virtual: true,
          };
        }
      }

      equityCurve.push({
        timestamp: closeTime,
        equity: cash + (position?.quantity ?? 0) * candle.close,
      });
    }

    // Force-close a still-open position at the last evaluated close so every
    // trade is realized and the equity identity holds
    let openPositionForcedClosed = false;
    if (position && lastCandle) {
      fill(
        'sell',
        'exit_time',
        lastCandle.close,
        (position as StrategyPosition).quantity,
        lastCandle.timestamp + tfMs,
        'end of backtest data — position marked closed',
      );
      closeTrade('end_of_data', lastCandle.timestamp);
      openPositionForcedClosed = true;
      if (equityCurve.length > 0) {
        equityCurve[equityCurve.length - 1].equity = cash;
      }
    }

    return {
      pair,
      from: input.from,
      to: input.to,
      params,
      costs,
      initialEquity,
      finalEquity: cash,
      candleCounts: {
        regime: input.regimeCandles.length,
        entry: input.entryCandles.length,
      },
      trades,
      openPositionForcedClosed,
      equityCurve,
      metrics: computeMetrics({
        trades,
        equityCurve,
        initialEquity,
        finalEquity: cash,
        from: input.from,
        to: input.to,
        firstPrice,
        lastPrice,
      }),
    };
  }
}

function sum(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}
