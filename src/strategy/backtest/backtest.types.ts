import { Candle } from '../../data-provider/data-provider.types';
import { StrategyParams, StrategySignalType } from '../strategy.types';

// ─── Costs ────────────────────────────────────────────────

export type BacktestCosts = {
  /** Taker fee per side, % of notional. Binance spot: 0.1 (0.075 with BNB). */
  feePct: number;
  /** Slippage allowance per fill, % applied against the fill direction. */
  slippagePct: number;
};

export const DEFAULT_BACKTEST_COSTS: BacktestCosts = {
  feePct: 0.1,
  slippagePct: 0.03,
};

// ─── Trades ───────────────────────────────────────────────

export type BacktestFill = {
  /** Close time of the candle the fill happened on. */
  timestamp: number;
  side: 'buy' | 'sell';
  type: StrategySignalType;
  /** Signal/level price before slippage. */
  price: number;
  /** Executed price after slippage. */
  fillPrice: number;
  quantity: number;
  /** Fee in quote currency. */
  fee: number;
  reason: string;
};

/** 'end_of_data' marks a position force-closed at the last candle of the run. */
export type BacktestExitType =
  | Exclude<StrategySignalType, 'entry'>
  | 'end_of_data';

/** One full round trip (entry → flat), partial exits included as fills. */
export type BacktestTrade = {
  pair: string;
  entryTime: number;
  exitTime: number;
  /** Signal price the position/stop math is based on (as live). */
  entryPrice: number;
  entryFillPrice: number;
  /** Quantity-weighted average exit fill price. */
  exitPrice: number;
  quantity: number;
  riskPerUnit: number;
  initialStop: number;
  /** PnL after slippage, before fees (quote). */
  grossPnl: number;
  fees: number;
  /** PnL after slippage and fees (quote). */
  netPnl: number;
  /** netPnl / (riskPerUnit × quantity) — realized R multiple. */
  rMultiple: number;
  /** Final exit reason; a partial take-profit shows up in `fills`, not here. */
  exitType: BacktestExitType;
  tookPartial: boolean;
  holdingCandles: number;
  fills: BacktestFill[];
};

// ─── Results ──────────────────────────────────────────────

export type EquityPoint = { timestamp: number; equity: number };

export type BacktestMetrics = {
  tradeCount: number;
  /** % of trades with positive net PnL. */
  winRate: number | null;
  /** Gross winning PnL / |gross losing PnL| (net of costs per trade). */
  profitFactor: number | null;
  /** Mean realized R multiple per trade. */
  expectancyR: number | null;
  avgWinR: number | null;
  avgLossR: number | null;
  maxConsecutiveLosses: number;
  /** Peak-to-trough drawdown of the mark-to-market equity curve, %. */
  maxDrawdownPct: number;
  totalReturnPct: number;
  cagrPct: number | null;
  buyHoldReturnPct: number | null;
  grossPnl: number;
  totalFees: number;
  netPnl: number;
  /** Total fees as % of gross PnL (null when gross PnL is not positive). */
  feeShareOfGrossPct: number | null;
  exitTypeCounts: Record<string, number>;
  partialTakeProfitCount: number;
};

/** Acceptance bar before real funds — see doc/strategy-engine.md. */
export const ACCEPTANCE_GATE = {
  minTrades: 100,
  minProfitFactor: 1.3,
  maxDrawdownPct: 25,
};

export type BacktestResult = {
  pair: string;
  /** Evaluated range (warm-up candles before `from` are excluded from trading). */
  from: number;
  to: number;
  params: StrategyParams;
  costs: BacktestCosts;
  initialEquity: number;
  finalEquity: number;
  candleCounts: { regime: number; entry: number };
  trades: BacktestTrade[];
  openPositionForcedClosed: boolean;
  equityCurve: EquityPoint[];
  metrics: BacktestMetrics;
};

export type BacktestRunInput = {
  pair: string;
  params: StrategyParams;
  costs: BacktestCosts;
  initialEquity: number;
  /**
   * Sorted closed candles including warm-up history before `from`.
   * When regime and entry timeframes are equal, pass the same array to both.
   */
  regimeCandles: Candle[];
  entryCandles: Candle[];
  /** Trading is evaluated only for entry candles opening at/after `from`. */
  from: number;
  /** Entry candles closing after `to` are ignored. */
  to: number;
};
