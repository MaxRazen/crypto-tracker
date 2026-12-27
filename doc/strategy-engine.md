# Strategy Engine Module

Runs the multi-timeframe trend-pullback strategy autonomously, alongside (and fully independent of) the manual rule engine.

Source: `src/strategy/` · UI: **Strategy** tab · API: `/api/strategy` (Swagger tag `strategy`)

---

## Concepts

### The strategy in one paragraph

Trend direction is decided on a higher timeframe (default **1h**: EMA50 > EMA200, ADX ≥ 22, RSI > 50); entries are timed on a lower timeframe (default **15m**: EMA9 crossing above EMA21 on a closed candle); risk is controlled by ATR (initial stop at entry − 2×ATR, Supertrend trailing, partial take-profit at +1.5R with a breakeven stop move, regime and time exits). A volatility floor (`minStopDistancePct`, default 0.8%) skips entries whose stop distance wouldn't clear round-trip fees — quiet-market trades are the ones that turn expectancy negative.

### Why this strategy

- **Trend following, not mean reversion.** Loss prevention comes first. Mean reversion wins more often (60–90%) but hides rare, very large losses; trend following wins 40–55% of trades with losses capped by the stop.
- **Judge it by expectancy, not win rate**, and over 100 trades, not a week. Losing streaks of 5–10 trades are normal and no reason to switch it off.
- **Higher-timeframe filter plus ADX.** EMA crossovers lose money in sideways markets; the regime filter is there to skip them.
- **15m entries, not 5m.** At 0.1% fee per side the average 5m move barely covers the round trip.
- **Liquid majors only** (BTC, ETH, perhaps SOL, BNB). Spread and slippage eat a small edge on low caps.

### State machine (per pair)

```
flat ──(regime ok + volatility ok + EMA cross-up on closed entry candle)──▶ long
long ──(exit decision)──▶ flat        exits, in priority order:
                                        1. stop / trailing stop   (checked every tick)
                                        2. partial TP at +1.5R    (once; stop → breakeven)
                                        3. regime flip / ADX collapse
                                        4. time stop (flat too long)
```

State is persisted to the `strategies` table on every transition, so a restart resumes an open position with its stop intact.

### Modes

| Mode | Behavior |
|------|----------|
| `signal` | Full evaluation with a **virtual** position; emits signals only. Default. |
| `auto` | Additionally places market orders via `OrderService` — which itself only submits when the app runs with `MODE=live`. |

The semi-autonomous ladder: `signal` → `auto` + `MODE=plane` → `auto` + `MODE=live`. The engine is fully inactive under `MODE=idle`, same as the rule engine.

### Position sizing

Fixed-fractional: `quantity = equity × riskPerTradePct% / (entry − stop)`, capped by `maxPositionQuote` notional. Equity is the free quote balance (falls back to `maxPositionQuote` in signal mode or when the balance fetch fails).

### Isolation from the rule engine

The module registers its **own** `BinanceWsService` and `MarketDataService` instances (module-scoped providers, not imported from `DataProviderModule`). Rationale: a rule-engine hot reload calls `updateStreams()` on its WS service, tearing down every stream — a shared connection would drop the strategy's data feed mid-position. Each engine owns its stream lifecycle; Binance allows multiple connections.

---

## Files

| File | Responsibility |
|------|----------------|
| `strategy.types.ts` | Params (with defaults), state, snapshot, signal types |
| `strategy-indicators.ts` | talib wrappers (SMA/EMA/RSI + ATR/ADX with H/L/C input), Supertrend, `crossedAbove` |
| `strategy-logic.ts` | **Pure** decision functions — regime, entry, exit chain, trailing stop, sizing. No I/O; unit-tested; reused verbatim by the backtester |
| `strategy-engine.service.ts` | Orchestration: seeding, WS wiring, state machine, order placement, snapshot/signal emission |
| `strategy.repository.ts`, `entities/strategy.entity.ts` | Persistence (`strategies` table, pair-keyed) |
| `backtest/backtest-data.service.ts` | Historical kline fetch via CCXT (paginated, public endpoints) with a JSON cache under `.data/backtest/` |
| `backtest/backtest-runner.ts` | Replay engine — feeds cached candles through the same `strategy-logic.ts` functions the live engine calls |
| `backtest/backtest-report.ts` | Metrics (win rate, profit factor, expectancy R, max drawdown, CAGR vs buy & hold) and the acceptance-gate report |
| `backtest/backtest.cli.ts` | `yarn backtest` entry point |

## API

| Endpoint | Purpose |
|----------|---------|
| `GET /api/strategy` | All strategies with live snapshots (indicators, regime flags, position, signals) |
| `GET /api/strategy/defaults` | Default parameter set |
| `GET /api/strategy/:pair` | One snapshot |
| `POST /api/strategy` | Create (starts **disabled**, `signal` mode) |
| `PATCH /api/strategy/:pair` | Enable/disable, change mode, patch params |
| `DELETE /api/strategy/:pair` | Remove (does **not** close an open position) |

WebSocket broadcasts (existing `/api/ws` gateway): `strategy_update` (snapshot per tick), `strategy_signal` (entries/exits).

## Key parameters (defaults)

| Param | Default | Meaning |
|-------|---------|---------|
| `regimeTimeframe` / `entryTimeframe` | `1h` / `15m` | Filter vs trigger timeframes |
| `emaRegimeFast/Slow` | 50 / 200 | Regime trend direction |
| `adxEntryMin` / `adxExitMin` | 22 / 18 | Chop filter in / out |
| `emaFast/Slow` | 9 / 21 | Entry crossover |
| `atrStopMultiplier` | 2 | Initial stop distance in ATRs |
| `minStopDistancePct` | 0.8 | Volatility floor (fee protection) |
| `supertrendPeriod/Multiplier` | 10 / 3 | Trailing stop |
| `riskPerTradePct` | 1 | % equity risked per trade |
| `maxPositionQuote` | 1000 | Notional cap / virtual equity |
| `partialTakeProfitR` / `Pct` | 1.5 / 50 | Partial exit level and size |
| `timeStopCandles` / `MinR` | 48 / 0.5 | Time stop for going-nowhere trades |

## Backtesting

```
yarn backtest --pair BTC-USDT --from 2025-07-01
yarn backtest --pair BTC-USDT,ETH-USDT --from 2025-07-01 --to 2026-07-01 \
  --equity 1000 --fee 0.1 --slippage 0.03 --params '{"adxEntryMin":24}' \
  --json .data/backtest/results
```

The backtester replays historical Binance klines (fetched once, cached in `.data/backtest/`) through the **exact** decision functions the live engine uses — `computeRegime`, `computeEntry`, `shouldEnter`, `decideExit`, `computeTrailingStop`, `positionSize` — so backtest and live behavior cannot drift. Defaults: last 12 months, fee 0.1%/side, slippage 0.03%, initial equity = `maxPositionQuote`.

Fidelity model (documented in `backtest/backtest-runner.ts`):
- Rolling candle windows are capped at 500, matching the live `MarketDataService` buffer.
- Entries fill at the close of the signal candle (live sends a market order on the tick that closes the candle) plus slippage.
- Intra-candle stops: if a candle's low touches the stop, the exit fills at the stop level — or the open when the candle gapped below it (worst of stop/open) — minus slippage. When stop and partial-TP are both hit inside one candle, the stop wins.
- Regime/time exits evaluate on candle closes (live checks every tick).

The report prints the acceptance gate: **≥100 trades, profit factor > 1.3 after costs, max drawdown < 25%** — do not fund a parameter set that fails it. Then run it for 2–4 weeks without real orders (results within ~20% of the backtest) before going live with a small `riskPerTradePct`, e.g. 0.25.

## Known v1 limitations

- **Stops are engine-side, not exchange-side.** No STOP_LOSS_LIMIT rests on Binance; if the app is down, the position is unprotected. Top priority for the next iteration.
- Auto-mode entries assume the market order fills at signal price; actual average fill is not reconciled back into position state.
- No daily-loss circuit breaker (idea: stop for 24h after −3% of equity) or cross-pair concurrent-position cap (idea: 2–3). One position per pair is enforced.
- The backtester has no parameter sweep. Idea: a grid over `adxEntryMin` (18–28), `atrStopMultiplier` (1.5–3) and `minStopDistancePct` (0.5–1.2), tuned on 9 months and validated on the next 3; reject sets that win only on the first part.
