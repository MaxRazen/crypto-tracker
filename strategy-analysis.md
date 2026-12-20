# Strategy Analysis — (Semi-)Autonomous Trend Trading

**Date:** 2026-07-15
**Scope:** Select a trading strategy with positive statistical expectancy for crypto spot pairs (Binance), timeframes 5m–1h, low trade frequency, loss prevention as the top priority. Map it onto the existing crypto-tracker architecture (kline data provider, talib indicators, rule engine, order execution).

---

## 1. Framing: win rate is the wrong target — expectancy is

A key finding from the research: **win rate alone does not make a strategy profitable.** Backtests repeatedly show strategies with 44% win rate outperforming strategies with 80%+ win rate, because expectancy is:

```
Expectancy = (WinRate × AvgWin) − (LossRate × AvgLoss) − Fees − Slippage
```

Two statistically validated strategy families dominate crypto:

| Family | Typical win rate | Typical R:R | Risk profile |
|---|---|---|---|
| **Trend following** (EMA cross, Supertrend, breakout) | 40–55% | 1.5–3.0 | Many small losses, few large wins. Losses are *capped by design* (stop is part of the system). |
| **Mean reversion** (RSI oversold, Bollinger touch) | 60–90% | 0.3–0.8 | Many small wins, rare catastrophic losses (buying falling knives). |

Given the stated priority — **"potential loss should be prevented if possible"** — mean reversion is disqualified as the primary strategy: its high win rate hides fat-tail loss risk, which is exactly what we must avoid. Crypto majors (BTC, ETH) also trend aggressively, making trend following the statistically best-supported fit for this asset class.

Reference points from published backtests:
- BTC/USDT Supertrend (daily, 2017–2026): +1,054% total, max drawdown −61.5% vs −83.2% buy & hold — the main value is *drawdown protection*, our priority.
- SuperTrend adaptive on BTC 4H: profit factor 1.94 at only a 46.1% win rate (154 trades).
- EMA 9/21 crossover on BTC daily: best performer in a 64-strategy comparison at 44.3% win rate — winners ~2× the size of losers.
- Realistic bar: 60–70% win rate is *excellent*; anything backtesting above ~90% is almost certainly overfit or look-ahead-biased.
- Statistical validity requires **100+ trades** in a backtest before trusting any number.

---

## 2. Recommended strategy: Multi-timeframe trend-pullback with ATR risk control

A hybrid designed for the 5m–1h constraint and low frequency: **trend direction decided on 1h, entries timed on 15m, exits managed by volatility (ATR).** Using the higher timeframe as a regime filter is the single most consistent improvement found across backtests — it removes most whipsaw trades, which is where trend systems bleed.

### 2.1 Regime filter (1h) — "are we allowed to buy at all?"

| Condition | Indicator | Rule |
|---|---|---|
| Trend direction | EMA(50) vs EMA(200) on 1h | EMA50 > EMA200 → long-only regime; else no entries |
| Trend strength | ADX(14) on 1h | ADX > 22 → trending; ADX < 20 → sit out (chop filter) |
| Momentum sanity | RSI(14) on 1h | RSI > 50 required for longs |

The ADX filter is critical: Supertrend/EMA systems' documented weakness is sideways markets ("whipsaws"). ADX < 20 means ranging — no signal is taken regardless of crossovers.

### 2.2 Entry trigger (15m) — "when exactly do we buy?"

Two interchangeable triggers (pick one, backtest both):

**A. EMA pullback (preferred — better entry price, fewer trades):**
- Price pulls back to EMA(21) on 15m (touch or close within 0.25×ATR of it),
- RSI(14) on 15m dipped below 45 and turns back above 50,
- Entry: limit order near EMA(21), or market on the RSI recross.

**B. EMA crossover (simpler, mechanical):**
- EMA(9) crosses above EMA(21) on 15m while the 1h regime filter is green.
- Entry: market order on candle close.

Expected frequency on BTC/ETH with the regime filter: roughly 1–5 trades per week per symbol — matching the "not too frequent" requirement.

### 2.3 Exit rules — where loss prevention actually lives

This is the most important section. The entry is ~30% of the edge; exits and sizing are the rest.

| Exit | Definition | Purpose |
|---|---|---|
| **Initial stop-loss** | Entry − 2.0 × ATR(14, 15m). Placed *immediately* with the entry. | Caps the max loss per trade. Non-negotiable. |
| **Trailing stop** | Supertrend(10, 3) on 15m, or trail at highest-close − 2.5 × ATR | Lets winners run, converts open profit into realized profit |
| **Partial take-profit** | Sell 50% at +1.5R (1.5 × initial risk), move stop to breakeven | Raises effective win rate, removes emotional pressure |
| **Regime exit** | 1h EMA50 crosses below EMA200, or ADX collapses < 18 | Hard "market changed" abort |
| **Time stop** | Position flat (< +0.5R) after 48 × 15m candles (~12h) | Frees capital from dead trades |

### 2.4 Position sizing (fixed-fractional)

```
quantity = (accountEquity × riskPerTrade) / (entryPrice − stopPrice)
riskPerTrade = 0.5–1.0% of equity
```

With a 2×ATR stop and 1% risk, a full losing streak of 10 trades costs ~10% of equity — survivable. This rule alone is a bigger loss-preventer than any indicator.

Additional guards:
- Max 2–3 concurrent positions across all symbols.
- Daily loss limit: stop trading for 24h after −3% equity day.
- No entries within 15 min of major scheduled events (FOMC/CPI) if feasible.

### 2.5 Symbol universe

High-liquidity majors only — spread and slippage destroy small edges on low caps:
**BTC/USDT, ETH/USDT**, optionally SOL/USDT, BNB/USDT. Start with 2 symbols.

---

## 3. Parameters to track (the state the app needs per symbol)

Per symbol, per evaluation tick:

**1h timeframe (regime):**
| Parameter | Source | Notes |
|---|---|---|
| EMA(50), EMA(200) | talib EMA on 1h closes | needs ≥ 210 seeded candles |
| ADX(14) | talib ADX — needs **high/low/close** | currently unsupported (close-only pipeline) |
| RSI(14) | talib RSI | supported |

**15m timeframe (entry/exit):**
| Parameter | Source | Notes |
|---|---|---|
| EMA(9), EMA(21) | talib EMA | supported |
| RSI(14) | talib RSI | supported |
| ATR(14) | talib ATR — needs **high/low/close** | required for stops & sizing |
| Supertrend(10, 3) | derived from ATR (not in talib; ~20 lines of code) | trailing exit |

**Position/account state:**
- entry price, initial stop, current trailing stop, realized R multiple
- open position count, equity, daily realized PnL (for circuit breakers)
- last N trade outcomes (for live expectancy monitoring)

**Data sources — all already available in the stack:**
- Binance kline WebSocket streams (`@kline_15m`, `@kline_1h`) — already implemented in `binance-ws.service.ts`
- REST kline backfill for indicator seeding — already implemented (ccxt / @binance/spot)
- Order/fill tracking — already implemented (`order.service.ts`, `position.repository.ts`)
- No external data needed for v1 (no funding rates, order-book depth, or sentiment — those are optimizations, not requirements)

---

## 4. Gap analysis: current engine vs strategy requirements

Reviewed `rule-engine.service.ts`, `indicator.service.ts`, `rule.types.ts`. The current engine evaluates activators as `indicator <op> staticValue` and fires one-shot actions. The strategy needs more:

| # | Gap | Current state | Needed |
|---|---|---|---|
| 1 | **HLC-input indicators (ATR, ADX)** | `IndicatorService` feeds only `closes` to talib; map has only close-based overlap indicators (SMA/EMA/RSI/WMA/…) | Pass high/low/close arrays; add ATR, ADX (and MACD/BBANDS for later) to `TALIB_NAME_MAP` with multi-output handling |
| 2 | **Indicator-vs-indicator comparison** | Activators compare only against a static `value` string | `ema(50) gte ema(200)`-style activators (dynamic right-hand side) |
| 3 | **Crossover semantics** | `gte/lte` are level checks — a crossover can't be distinguished from "has been above for 3 days" | Optional `cross` side: condition true only on transition between the previous and current closed candle |
| 4 | **Stop-loss orders** | Actions are plain limit/market buy/sell at trigger time | On entry fill, place an exchange-side STOP_LOSS(_LIMIT) — protection must live on the exchange, not only in the app (loss-prevention priority; app crash ≠ unprotected position) |
| 5 | **Dynamic prices/quantities** | `price` and `quantity.value` are static strings | Expressions relative to trigger context: `entry - 2*atr(14)`, quantity from risk formula |
| 6 | **Position-aware state machine** | One-shot rules + activate/deactivate chaining exists (usable!) but no notion of "in position" | Strategy template that generates the entry→manage→exit rule chain per symbol, driven by position state |
| 7 | **Trailing logic** | Nothing re-evaluates after entry | Periodic job: recompute Supertrend/ATR trail, amend the stop order upward only |
| 8 | **Backtester** | None | Replay historical klines through the same indicator + rule path; must produce ≥100 simulated trades before real money |

The existing `activate`/`deactivate` action chaining is a genuine asset: the entry rule can activate the exit rules and deactivate itself, forming the state machine with minimal new machinery.

---

## 5. Suggested build order

1. **Indicator layer** — extend `IndicatorService` to HLC inputs; add ATR, ADX; add Supertrend as a derived indicator. (Small, isolated, unblocks everything.)
2. **Rule engine v2** — dynamic comparisons (indicator vs indicator), `cross` semantics, dynamic price/quantity expressions.
3. **Protective orders** — auto stop-loss placement on entry fill; trailing stop updater.
4. **Backtest harness** — feed historical klines through the existing evaluation path; measure win rate, profit factor, max drawdown, expectancy after fees (Binance spot taker 0.1%, less with BNB).
5. **Paper trading** — the mode config (`isIdleMode`) suggests a dry-run mode exists/is close; run the full loop live without real orders for 2–4 weeks.
6. **Live with minimum size** — 0.25% risk per trade, BTC/ETH only, semi-autonomous (notification action → manual confirm) before full autonomy.

**Acceptance bar before real funds** (from the backtesting literature): ≥100 trades in backtest, profit factor > 1.3 *after fees*, max drawdown < 25%, and paper-trade results within ~20% of backtest metrics.

---

## 6. Implementation status (2026-07-15)

Implemented as a standalone `src/strategy/` module running **alongside** the manual rule engine (which is untouched):

- **Isolation:** the strategy engine owns its own Binance WS connection and candle buffers (module-scoped `BinanceWsService`/`MarketDataService` instances), so rule-engine hot reloads and strategy reloads can't interfere with each other.
- **Indicators:** `strategy-indicators.ts` — EMA/RSI via talib, ATR/ADX via talib with full high/low/close input, Supertrend derived from ATR. Full series returned so crossovers are detected as transitions, not level checks. The legacy `IndicatorService` placeholder is untouched.
- **Decision logic:** `strategy-logic.ts` — pure functions (regime, entry, exit priority chain, trailing stop, fixed-fractional sizing), unit-tested in `strategy-logic.spec.ts`.
- **State machine:** flat → long per pair, persisted in SQLite (`strategies` table) so restarts don't orphan positions. Exits in priority order: stop (checked every tick) → partial TP at 1.5R with breakeven move → regime exit → time stop. Volatility floor (`minStopDistancePct`, default 0.8%) implements the fee-viability filter: entries are skipped when the stop distance (1R) wouldn't clear the 0.2% round-trip fee by ~4×, which is where quiet-market trades turn expectancy-negative.
- **Modes per strategy:** `signal` (default — full evaluation with a virtual position, emits signals only) and `auto` (places market orders via the existing OrderService, which itself only submits in `MODE=live`). This is the semi-autonomous ladder: signal → auto+plane → auto+live.
- **UI:** new "Strategy" tab — per-pair cards with on/off toggle, regime/entry/position panels, live WS updates (`strategy_update`/`strategy_signal`), parameter editor, recent signals.
- **API:** `GET/POST /api/strategy`, `PATCH/DELETE /api/strategy/:pair`, `GET /api/strategy/defaults` (JWT-guarded, in Swagger).

A semi-manual companion was added on 2026-07-16: the **MA Watcher** (`src/ma-watcher/`, `doc/ma-watcher.md`) — triple-MA (7/25/99) cross monitoring per timeframe that re-activates pre-made one-shot rules in the existing rule engine. It covers the "human decides execution, machine supplies timing" middle ground between manual rules and this autonomous strategy.

Known v1 limitations (deliberate scope cuts):
- Stops are engine-side, not exchange-side (no STOP_LOSS_LIMIT order resting on Binance). If the app is down, the position is unprotected. **Next iteration priority.**
- Auto-mode entries assume the market order fills at the signal price; actual average fill isn't reconciled back into the position state.
- No daily-loss circuit breaker or max-concurrent-positions guard yet (single position per pair is enforced).

## 7. Backtesting — implementation plan (next iteration)

The engine was deliberately split so that `strategy-logic.ts` is pure. The backtester replays candles through the exact same decision functions the live engine uses — no strategy reimplementation, no drift between backtest and live.

**Phase 1 — data (1–2 days):**
- `BacktestDataService`: fetch historical klines via existing CCXT integration, paginated (Binance caps 1000/request), for both timeframes; cache to SQLite or parquet-like JSON files under `.data/backtest/`.
- Target: ≥ 12 months of 15m + 1h candles for BTC/ETH (≈ 35k + 9k candles per symbol).

**Phase 2 — replay engine (2–3 days):**
- `BacktestRunner`: iterate 15m candles chronologically; maintain rolling windows for both timeframes (1h candles interleaved by timestamp — evaluate regime only on closed 1h candles, exactly like live).
- Reuse `computeRegime`/`computeEntry`/`shouldEnter`/`decideExit`/`computeTrailingStop`/`positionSize` unchanged.
- Intra-candle stop model: within each 15m candle, assume the stop is hit if `low <= stop` and fill at `stop` price minus slippage allowance (conservative: fills at worst of stop/open).
- Costs: 0.1% per side (parameter; 0.075% BNB variant), plus slippage parameter (default 0.03%).

**Phase 3 — metrics & reporting (1–2 days):**
- Per run: trade list, win rate, profit factor, expectancy in R, max drawdown, CAGR vs buy & hold, fee share of gross PnL, trade count.
- Acceptance gate (from section 5): ≥100 trades, profit factor > 1.3 after costs, max drawdown < 25%.
- Expose as CLI (`yarn backtest --pair BTC-USDT --from 2025-07-01`) first; UI tab later.

**Phase 4 — parameter sweep (optional):**
- Grid over `adxEntryMin` (18–28), `atrStopMultiplier` (1.5–3), `minStopDistancePct` (0.5–1.2) with walk-forward split (train 9 months / validate 3) to avoid overfitting. Reject any parameter set that only wins in-sample.

## 8. Honest caveats

- No public "positive win rate" claim survives contact with fees and slippage untested — the published numbers above are directional evidence, not guarantees. Our own backtest on our own execution path is the only number that counts.
- 5m as an entry timeframe was considered and rejected for v1: at 0.1% taker fee per side, 5m signals' average move barely clears round-trip costs. 15m entry / 1h regime is the sweet spot within the given constraint window. 5m can later serve purely for *entry price refinement*, not signal generation.
- Trend following has losing streaks of 5–10 trades by design. The system must be judged on 100-trade windows, not weekly PnL — worth encoding as a dashboard metric so nobody (human or bot) panic-disables it during a normal streak.

---

## Sources

- [Best Trading Strategy Win Rate: 64 Backtests Ranked — Quant Signals](https://quant-signals.com/best-trading-strategy-win-rate/)
- [Bitcoin Supertrend Strategy Backtest 2017–2026 — Boring Edge](https://boringedge.com/bitcoin-supertrend-strategy-backtest/)
- [SuperTrend Indicator: Trailing Stop Strategy — LuxAlgo](https://www.luxalgo.com/blog/supertrend-indicator-trailing-stop-strategy/)
- [How to Use ATR in a Crypto Trading Strategy (with Backtest) — Coinquant](https://www.coinquant.ai/blog/how-to-use-atr-in-a-crypto-trading-strategy-with-backtest)
- [SuperTrend AI Adaptive Strategy BTC — TradingView](https://www.tradingview.com/script/kZVrTReu-SuperTrend-AI-Adaptive-Strategy-BTC/)
- [Supertrend Indicator: Formula, Best Settings — Mudrex](https://mudrex.com/learn/supertrend-indicator/)
- [Crypto Backtesting in 2026: Definitive Guide — Cointester](https://medium.com/@cointesterio/crypto-backtesting-in-2026-the-definitive-guide-to-building-profitable-strategies-9be131b38c31)
- [RSI Trading Strategy: Backtest & Settings — QuantifiedStrategies](https://www.quantifiedstrategies.com/rsi-trading-strategy/)
- [EMA Cross + RSI + ADX Autotrade Strategy — TradingView](https://www.tradingview.com/script/e7XQPek8-EMA-Cross-RSI-ADX-Autotrade-Strategy-V2/)
- [EMA 12/50 Crossovers Crypto Strategy — altFINS](https://altfins.com/knowledge-base/ema-12-50-crossovers/)
- [The Supertrend Indicator Backtested — Quantified Strategies](https://quantifiedstrategies.substack.com/p/supertrend-indicator)
