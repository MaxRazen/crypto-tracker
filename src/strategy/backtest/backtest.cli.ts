import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { timeframeToMs } from '../strategy-logic';
import { DEFAULT_STRATEGY_PARAMS, StrategyParams } from '../strategy.types';
import { BacktestDataService } from './backtest-data.service';
import { formatReport } from './backtest-report';
import { BacktestRunner } from './backtest-runner';
import { BacktestResult, DEFAULT_BACKTEST_COSTS } from './backtest.types';

/**
 * Backtest CLI — replays historical Binance klines through the live strategy
 * decision path (strategy-logic.ts). See strategy-analysis.md §7.
 *
 *   yarn backtest --pair BTC-USDT --from 2025-07-01
 *   yarn backtest --pair BTC-USDT,ETH-USDT --from 2025-07-01 --to 2026-07-01 \
 *     --equity 1000 --fee 0.1 --slippage 0.03 \
 *     --params '{"adxEntryMin":24}' --json .data/backtest/results
 */

const USAGE = `Usage: yarn backtest --pair BTC-USDT [options]

Options:
  --pair       Pair(s), comma-separated (default BTC-USDT)
  --from       Start date, ISO (default: 12 months ago)
  --to         End date, ISO (default: now)
  --equity     Initial quote equity (default: params.maxPositionQuote)
  --fee        Taker fee % per side (default ${DEFAULT_BACKTEST_COSTS.feePct})
  --slippage   Slippage % per fill (default ${DEFAULT_BACKTEST_COSTS.slippagePct})
  --params     JSON overrides for strategy params, e.g. '{"adxEntryMin":24}'
  --json       Directory to write full result JSON (trades, equity curve)
  --cache-dir  Kline cache directory (default .data/backtest)
  -h, --help   Show this help
`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      pair: { type: 'string', default: 'BTC-USDT' },
      from: { type: 'string' },
      to: { type: 'string' },
      equity: { type: 'string' },
      fee: { type: 'string' },
      slippage: { type: 'string' },
      params: { type: 'string' },
      json: { type: 'string' },
      'cache-dir': { type: 'string', default: '.data/backtest' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    console.log(USAGE);
    return;
  }

  const params: StrategyParams = {
    ...DEFAULT_STRATEGY_PARAMS,
    ...(values.params ? JSON.parse(values.params) : {}),
  };
  const costs = {
    feePct: values.fee ? parseFloat(values.fee) : DEFAULT_BACKTEST_COSTS.feePct,
    slippagePct: values.slippage
      ? parseFloat(values.slippage)
      : DEFAULT_BACKTEST_COSTS.slippagePct,
  };

  const to = values.to ? parseDate(values.to, '--to') : Date.now();
  const from = values.from
    ? parseDate(values.from, '--from')
    : to - 365 * 86_400_000;
  if (from >= to) throw new Error('--from must be before --to');

  const initialEquity = values.equity
    ? parseFloat(values.equity)
    : params.maxPositionQuote;
  if (!(initialEquity > 0)) throw new Error('--equity must be > 0');

  const regimeTfMs = timeframeToMs(params.regimeTimeframe);
  const entryTfMs = timeframeToMs(params.entryTimeframe);
  // Warm-up mirrors the live engine's seeding depth (strategy-engine.service.ts)
  const regimeWarmupMs = (params.emaRegimeSlow + 60) * regimeTfMs;
  const entryWarmupMs =
    (Math.max(
      params.emaSlow,
      params.atrPeriod * 3,
      params.adxPeriod * 3,
      params.rsiPeriod * 3,
      params.supertrendPeriod * 3,
    ) +
      60) *
    entryTfMs;

  const dataService = new BacktestDataService(values['cache-dir']);
  const runner = new BacktestRunner();
  const results: BacktestResult[] = [];

  for (const pair of values.pair.split(',').map((p) => p.trim())) {
    const regimeCandles = await dataService.getCandles(
      pair,
      params.regimeTimeframe,
      from - regimeWarmupMs,
      to,
    );
    const entryCandles =
      params.entryTimeframe === params.regimeTimeframe
        ? regimeCandles
        : await dataService.getCandles(
            pair,
            params.entryTimeframe,
            from - entryWarmupMs,
            to,
          );

    if (entryCandles.length === 0 || regimeCandles.length === 0) {
      console.error(`No candle data for ${pair} — skipping`);
      continue;
    }

    const result = runner.run({
      pair,
      params,
      costs,
      initialEquity,
      regimeCandles,
      entryCandles,
      from,
      to,
    });
    results.push(result);

    console.log('\n' + formatReport(result) + '\n');

    if (values.json) {
      const file = path.join(
        values.json,
        `${pair}-${isoDate(from)}-${isoDate(to)}.json`,
      );
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(result, null, 2));
      console.log(`Full result written to ${file}\n`);
    }
  }

  if (results.length > 1) {
    console.log('─── Summary ' + '─'.repeat(35));
    for (const r of results) {
      const m = r.metrics;
      console.log(
        `${r.pair.padEnd(10)} trades ${String(m.tradeCount).padStart(4)} · win ${fmt(m.winRate)}% · PF ${fmt(m.profitFactor)} · exp ${fmt(m.expectancyR)}R · maxDD ${m.maxDrawdownPct.toFixed(1)}% · return ${fmt(m.totalReturnPct)}%`,
      );
    }
  }
}

function parseDate(value: string, flag: string): number {
  const ts = Date.parse(value);
  if (Number.isNaN(ts)) throw new Error(`Invalid date for ${flag}: ${value}`);
  return ts;
}

function isoDate(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function fmt(n: number | null): string {
  if (n === null) return '—';
  if (!Number.isFinite(n)) return '∞';
  return n.toFixed(2);
}

main().catch((err) => {
  console.error(`Backtest failed: ${err.message}`);
  process.exitCode = 1;
});
