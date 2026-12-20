import {
  ACCEPTANCE_GATE,
  BacktestMetrics,
  BacktestResult,
  BacktestTrade,
  EquityPoint,
} from './backtest.types';

// ─── Metrics ──────────────────────────────────────────────

export function computeMetrics(input: {
  trades: BacktestTrade[];
  equityCurve: EquityPoint[];
  initialEquity: number;
  finalEquity: number;
  from: number;
  to: number;
  firstPrice: number | null;
  lastPrice: number | null;
}): BacktestMetrics {
  const { trades, equityCurve, initialEquity, finalEquity } = input;

  const wins = trades.filter((t) => t.netPnl > 0);
  const losses = trades.filter((t) => t.netPnl <= 0);
  const grossWin = sum(wins.map((t) => t.netPnl));
  const grossLoss = Math.abs(sum(losses.map((t) => t.netPnl)));

  const rValues = trades.map((t) => t.rMultiple);
  const winR = wins.map((t) => t.rMultiple);
  const lossR = losses.map((t) => t.rMultiple);

  let maxConsecutiveLosses = 0;
  let streak = 0;
  for (const trade of trades) {
    streak = trade.netPnl <= 0 ? streak + 1 : 0;
    maxConsecutiveLosses = Math.max(maxConsecutiveLosses, streak);
  }

  let peak = initialEquity;
  let maxDrawdownPct = 0;
  for (const point of equityCurve) {
    peak = Math.max(peak, point.equity);
    if (peak > 0) {
      maxDrawdownPct = Math.max(
        maxDrawdownPct,
        ((peak - point.equity) / peak) * 100,
      );
    }
  }

  const days = (input.to - input.from) / 86_400_000;
  const cagrPct =
    days > 0 && initialEquity > 0 && finalEquity > 0
      ? (Math.pow(finalEquity / initialEquity, 365 / days) - 1) * 100
      : null;

  const exitTypeCounts: Record<string, number> = {};
  for (const trade of trades) {
    exitTypeCounts[trade.exitType] = (exitTypeCounts[trade.exitType] ?? 0) + 1;
  }

  const grossPnl = sum(trades.map((t) => t.grossPnl));
  const totalFees = sum(trades.map((t) => t.fees));

  return {
    tradeCount: trades.length,
    winRate: trades.length > 0 ? (wins.length / trades.length) * 100 : null,
    profitFactor:
      grossLoss > 0
        ? grossWin / grossLoss
        : trades.length > 0
          ? Infinity
          : null,
    expectancyR: mean(rValues),
    avgWinR: mean(winR),
    avgLossR: mean(lossR),
    maxConsecutiveLosses,
    maxDrawdownPct,
    totalReturnPct:
      initialEquity > 0
        ? ((finalEquity - initialEquity) / initialEquity) * 100
        : 0,
    cagrPct,
    buyHoldReturnPct:
      input.firstPrice !== null &&
      input.lastPrice !== null &&
      input.firstPrice > 0
        ? ((input.lastPrice - input.firstPrice) / input.firstPrice) * 100
        : null,
    grossPnl,
    totalFees,
    netPnl: sum(trades.map((t) => t.netPnl)),
    feeShareOfGrossPct: grossPnl > 0 ? (totalFees / grossPnl) * 100 : null,
    exitTypeCounts,
    partialTakeProfitCount: trades.filter((t) => t.tookPartial).length,
  };
}

// ─── Report ───────────────────────────────────────────────

export function formatReport(result: BacktestResult): string {
  const m = result.metrics;
  const p = result.params;
  const days = Math.round((result.to - result.from) / 86_400_000);

  const gate = evaluateAcceptanceGate(m);

  const lines = [
    `─── Backtest: ${result.pair} ${'─'.repeat(Math.max(3, 40 - result.pair.length))}`,
    `Period          ${date(result.from)} → ${date(result.to)}  (${days} days)`,
    `Setup           ${p.regimeTimeframe} regime (EMA ${p.emaRegimeFast}/${p.emaRegimeSlow}, ADX≥${p.adxEntryMin}) · ${p.entryTimeframe} entry (EMA ${p.emaFast}/${p.emaSlow}) · ${p.atrStopMultiplier}×ATR stop`,
    `Costs           fee ${result.costs.feePct}%/side · slippage ${result.costs.slippagePct}%`,
    `Candles         ${result.candleCounts.regime} regime · ${result.candleCounts.entry} entry`,
    ``,
    `Trades          ${m.tradeCount}${result.openPositionForcedClosed ? '  (last position force-closed at end of data)' : ''}`,
    `Win rate        ${pct(m.winRate)}`,
    `Profit factor   ${num(m.profitFactor)}`,
    `Expectancy      ${signed(m.expectancyR)}R per trade  (avg win ${signed(m.avgWinR)}R · avg loss ${signed(m.avgLossR)}R)`,
    `Partials taken  ${m.partialTakeProfitCount} · max losing streak ${m.maxConsecutiveLosses}`,
    `Net PnL         ${signed(m.netPnl)} quote  (gross ${signed(m.grossPnl)}, fees ${m.totalFees.toFixed(2)}${m.feeShareOfGrossPct !== null ? ` = ${m.feeShareOfGrossPct.toFixed(1)}% of gross` : ''})`,
    `Equity          ${result.initialEquity.toFixed(2)} → ${result.finalEquity.toFixed(2)}  (${pct(m.totalReturnPct)}${m.cagrPct !== null ? `, CAGR ${pct(m.cagrPct)}` : ''})`,
    `Buy & hold      ${pct(m.buyHoldReturnPct)} over the same period`,
    `Max drawdown    −${m.maxDrawdownPct.toFixed(1)}%`,
    ``,
    `Exits           ${
      Object.entries(m.exitTypeCounts)
        .map(([type, count]) => `${type} ${count}`)
        .join(' · ') || '—'
    }`,
    ``,
    `Acceptance gate (≥${ACCEPTANCE_GATE.minTrades} trades · PF > ${ACCEPTANCE_GATE.minProfitFactor} · maxDD < ${ACCEPTANCE_GATE.maxDrawdownPct}%): ${gate.pass ? 'PASS' : `FAIL — ${gate.failures.join(', ')}`}`,
  ];
  return lines.join('\n');
}

export function evaluateAcceptanceGate(m: BacktestMetrics): {
  pass: boolean;
  failures: string[];
} {
  const failures: string[] = [];
  if (m.tradeCount < ACCEPTANCE_GATE.minTrades) {
    failures.push(
      `only ${m.tradeCount} trades (statistically insufficient, need ${ACCEPTANCE_GATE.minTrades})`,
    );
  }
  if (
    m.profitFactor === null ||
    m.profitFactor <= ACCEPTANCE_GATE.minProfitFactor
  ) {
    failures.push(
      `profit factor ${num(m.profitFactor)} ≤ ${ACCEPTANCE_GATE.minProfitFactor}`,
    );
  }
  if (m.maxDrawdownPct >= ACCEPTANCE_GATE.maxDrawdownPct) {
    failures.push(
      `max drawdown ${m.maxDrawdownPct.toFixed(1)}% ≥ ${ACCEPTANCE_GATE.maxDrawdownPct}%`,
    );
  }
  return { pass: failures.length === 0, failures };
}

// ─── formatting helpers ───────────────────────────────────

function sum(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}

function mean(values: number[]): number | null {
  return values.length > 0 ? sum(values) / values.length : null;
}

function date(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function num(n: number | null): string {
  if (n === null) return '—';
  if (!Number.isFinite(n)) return '∞';
  return n.toFixed(2);
}

function pct(n: number | null): string {
  return n === null ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
}

function signed(n: number | null): string {
  return n === null ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}`;
}
