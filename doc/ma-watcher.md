# MA Watcher Module

Semi-manual triple-MA cross monitor — the Binance-chart `MA(7,25,99)` mental model turned into a background watcher that colors the UI per timeframe and bridges crossings into the **existing rule engine**, which stays the execution layer.

Source: `src/ma-watcher/` · UI: **MA Watch** tab · API: `/api/ma-watcher` (Swagger tag `ma-watcher`)

---

## Concepts

### States and crossings

Per pair × timeframe, three SMAs are computed from **closed candles only** (no intra-candle flicker):

| Cell state | Condition | Meaning |
|------------|-----------|---------|
| `red` | a < b | Bearish |
| `green` | a ≥ b | Bullish |
| `strong` | a ≥ b **and** b ≥ c | Established trend |

Crossings are transition events detected between the last two closed candles:

| Cross | Condition | Side | Optional rule link |
|-------|-----------|------|--------------------|
| `bullish` | a crosses above b | buy | `buyRuleUid` |
| `strong` | b crosses above c *while a ≥ b* | buy | `strongBuyRuleUid` |
| `bearish` | b crosses back above a | sell | `sellRuleUid` |

The bearish exit fires on the *first* crack in the trend (a losing its lead), not on full reversal — deliberate, loss-prevention-first asymmetry. If one candle somehow produces contradictory crossings, bearish is processed first.

### Rule bridge (why no rule-engine changes were needed)

Rules are one-shot: after triggering they deactivate themselves. The watcher simply **re-activates** a pre-made rule on each cross (`RuleService.updateRule(uid, {active: true})`); the rule-engine hot reload picks it up, the rule fires with *your* price/quantity/order-type settings, and goes dormant until the next cross.

Division of labor: **the watcher supplies timing, your rules own execution.** A cross type with no linked rule is signal-only (UI + WS event).

Recommended rule shape for immediate execution on activation: a trivially-true activator (e.g. `price gte 0`) plus the buy/sell action.

### Action timeframe

All configured timeframes are computed and displayed, but **only one** — `actionTimeframe` — may activate rules. The rest are informational (glance at 1h/1d for confluence before trusting a 15m signal). This prevents one market move from firing duplicate orders across four timeframes.

### Whipsaw caveat

A flat market produces alternating bullish/bearish crosses, and every bullish cross re-activates the buy rule. Defenses: use 15m/1h (not 5m) as the action timeframe, and/or link only the `strong` cross for entries. If that proves insufficient in practice, a cooldown-between-activations setting is the natural follow-up.

### Isolation

Same pattern as the strategy engine: module-scoped `BinanceWsService` + `MarketDataService` instances, so the rule engine, strategy engine, and MA watcher can never tear down each other's streams (see `doc/strategy-engine.md` for the rationale).

---

## Files

| File | Responsibility |
|------|----------------|
| `ma-watcher.types.ts` | Config, cell state, cross/signal, snapshot types + defaults |
| `ma-watcher-logic.ts` | **Pure** evaluation: SMA state + cross detection (unit-tested) |
| `ma-watcher-engine.service.ts` | Seeding, WS wiring, state cache, rule activation, snapshot/signal emission |
| `ma-watcher.repository.ts`, `entities/ma-watcher.entity.ts` | Persistence (`ma_watchers` table, pair-keyed) |

## Config (per pair)

| Field | Default | Meaning |
|-------|---------|---------|
| `periods` | `[7, 25, 99]` | SMA a/b/c, must be ascending |
| `timeframes` | `['5m', '15m', '1h']` | Computed & displayed (`1d` selectable) |
| `actionTimeframe` | first timeframe | The only timeframe that activates rules |
| `buyRuleUid` / `strongBuyRuleUid` / `sellRuleUid` | `null` | Rule links; `null` = signal-only for that cross |
| `enabled` | `false` | Watchers are created switched off |

## API

| Endpoint | Purpose |
|----------|---------|
| `GET /api/ma-watcher` | All watchers with live snapshots (states per timeframe, signals) |
| `GET /api/ma-watcher/:pair` | One snapshot |
| `POST /api/ma-watcher` | Create (disabled by default) |
| `PATCH /api/ma-watcher/:pair` | On/off, periods, timeframes, action timeframe, rule links |
| `DELETE /api/ma-watcher/:pair` | Remove (linked rules are untouched) |

WebSocket broadcasts: `ma_watcher_update` (snapshot per tick), `ma_cross_signal` (each cross, with `actionable`/`activated` flags showing whether a rule activation was attempted and succeeded).

## Usage walkthrough

1. **Rules tab** — create a deactivated buy rule and sell rule for the pair (order type, price, quantity are yours to choose).
2. **MA Watch tab** — add the pair, pick the action timeframe (15m or 1h recommended), link the rules, switch the watcher on.
3. Cells color live per timeframe; crossings on the action timeframe activate the linked rules; the signal history shows `→ rule ✓` / `✗` per cross.
