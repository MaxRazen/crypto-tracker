# Rule engine

Evaluates user-written rules on every price tick and runs their actions.

Source: `src/rule/` (storage, validation), `src/rule-engine/` (evaluation), `src/data-provider/` (candles, indicators) · UI: **Rules** tab · API: `/api/rules`

## Behaviour

- A rule watches one pair. When **all** its activators match, it runs its actions once and deactivates itself (one-shot). There is no OR: write two rules.
- Rules chain through `activate` / `deactivate`, which switch another rule on or off.
- Activators are level checks against a fixed number. Comparing two indicators and detecting a crossing are not supported; the [MA watcher](ma-watcher.md) covers MA crossings.
- `price` is the live price. Indicators use closed candles of the activator's timeframe.
- Any rule change (API, MCP, a rule firing) reloads the engine: active rules are read again and the streams are resubscribed. Changes within 100 ms are one reload.
- With `MODE=idle` nothing is evaluated. With `MODE=plane` rules fire and deactivate, and `activate` / `deactivate` are applied, but orders and notifications are only logged.

## Rule shape

Types: `src/rule/rule.types.ts`. The one validator, shared by REST and MCP: `src/rule/rule.validator.ts`.

| Field | Meaning |
|-------|---------|
| `uid` | Chosen by the author |
| `pair` | `BASE-QUOTE`, e.g. `SOL-USDT` |
| `active` | Only active rules are evaluated |
| `activatedAt` | When the rule last **fired** |
| `activators` | `{ type, side, value, timeframe }`. `type`: `price` or `name(period)` with sma, ma, ema, rsi, wma, dema, tema, trima, kama. `side`: `lte` / `gte`. `timeframe`: Binance intervals, required for `price` too |
| `actions` | `{ type, context }`, see below |
| `source` | `manual` or `agent`; orders of agent rules are held to the [agent limits](ai-manager.md#what-the-server-enforces) |
| `locked` | The agent cannot touch the rule |
| `note` | Free text |
| `market`, `fetchType`, `deadlines` | Stored, not used |

| Action | Context |
|--------|---------|
| `buy`, `sell` | `type`: `market` / `limit`; `price`: required for limit; `quantity`: `{ type: fixed / percent, value }`. See [order.md](order.md) |
| `activate`, `deactivate` | `ruleUid` |
| `notification`, `alert` | `channel`: `telegram`. Both do the same |
| `run_agent` | `{}`. See [ai-manager.md](ai-manager.md#rules-that-start-the-agent) |

Prices, quantities and thresholds are strings.

To add an indicator that takes closes and a period, add it to `TALIB_NAME_MAP` in `src/data-provider/data-provider.types.ts`.

## Data pipeline

```mermaid
sequenceDiagram
    participant Binance
    participant WS as BinanceWsService
    participant MD as MarketDataService
    participant DP as DataProviderService
    participant RE as RuleEngineService
    participant IND as IndicatorService
    participant ORD as OrderService
    participant RULE as RuleService

    Note over RE: onModuleInit
    RE->>RULE: getActiveRules()
    RULE-->>RE: Rule[]
    RE->>DP: initialize(subscriptions)
    DP->>MD: seedHistoricalData() via CCXT REST
    DP->>WS: subscribe(streams)
    WS->>Binance: WSS connect

    loop Every kline tick
        Binance->>WS: kline payload
        WS->>DP: KlineEvent
        DP->>MD: updateCandle()
        DP->>RE: onMarketUpdate$ next
        RE->>MD: getClosedCandles()
        RE->>IND: calculate("sma(25)", candles)
        IND-->>RE: indicator value
        Note over RE: evaluate activators (all must match)
        alt All activators match
            RE->>RULE: updateRule(uid, active:false)
            RE->>ORD: onOrderAction$ (buy/sell)
            RE->>RULE: onRuleActivation$ (activate/deactivate)
        end
    end

    Note over RULE: API mutates a rule
    RULE->>RE: onRulesChanged$
    RE->>DP: reinitialize(subscriptions)
```
