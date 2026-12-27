# Cryptocurrency tracker

## Roadmap

- [x] Ticker & worker implementation
- [x] Order manager integration
- [x] Enhance logging & tracing functionality
- [x] Rules API (CRUD endpoints, rule validation)
- [x] Basic WebUI to manage the rules
- [x] WebUI Authentication
- [x] Notification service integration
- [x] Strategy engine — autonomous multi-timeframe trend-pullback (signal/auto modes)
- [x] MA Watcher — triple-MA crossings bridged into the rule engine
- [x] Rule representation (live charts)
- [x] AI Agent support (MCP)
- [ ] Rule Engine indicators support
- [ ] Backtesting harness (plan: `strategy-analysis.md` §7)
- [ ] Exchange-side stop-loss orders for strategy positions

## Documentation

| Doc | Contents |
|-----|----------|
| [`strategy-analysis.md`](strategy-analysis.md) | Strategy research: why trend-following, expectancy vs win rate, fee viability, parameters, backtesting plan |
| [`doc/strategy-engine.md`](doc/strategy-engine.md) | Strategy engine module: state machine, modes, sizing, API, known limitations |
| [`doc/ma-watcher.md`](doc/ma-watcher.md) | MA watcher module: states/crossings, rule bridge, action timeframe, usage walkthrough |
| [`doc/order.md`](doc/order.md) | Order module: lifecycle, fills, positions |

### The three engines

The app runs three independent engines side by side. Each owns a **dedicated** Binance WS connection and candle buffers, so reloading one never disturbs the others:

| Engine | Style | Execution |
|--------|-------|-----------|
| Rule engine | Manual — static threshold rules you author | Rule actions (buy/sell/notify/chain) |
| MA watcher | Semi-manual — MA(7,25,99) crossings supply timing | Re-activates your pre-made one-shot rules |
| Strategy engine | Autonomous — full trend-pullback strategy | `signal` (virtual) or `auto` (real orders, live mode only) |

## WebUI

The WebUI is a Vue 3 SPA in `web`, served by NestJS in production.

### Development

```bash
# Terminal 1: NestJS API
yarn start:dev

# Terminal 2: Vite dev server (proxies /api and /auth to NestJS)
yarn dev:web
```

Open http://localhost:5173 for the WebUI.

### Production

```bash
yarn build    # Builds web + NestJS
yarn start:prod
```

The SPA is served at `/` when accessing the NestJS server (default port 3000).

### Auth

Requires Node.js 24.7+ (built-in argon2). Set the `WEB_AUTH` env var to `username:salt:hash` (argon2id). There is no default: login is refused until it is set.

```bash
yarn -s auth:hash myuser   # prompts for the password, prints WEB_AUTH=...
```

Or with the Docker image:

```bash
docker run --rm -it ghcr.io/maxrazen/hexnet-crypto node dist/auth/web-auth.cli.js myuser
```

### API docs

Swagger (`/api`, `/api-json`) is off by default because it is readable without login. Set `SWAGGER_UI=true` to enable it; `make gen:api` needs it on.

### Mode

Set `MODE` env var to control runtime behavior:

| Value   | Description |
|---------|-------------|
| `idle`  | No WebSocket subscription, no rules executed, no orders can be created |
| `plane` | WebSocket subscribed, rules evaluated, but no actions (orders, notifications, rule activations) — logs what would be applied |
| `live`  | Full functionality, production mode |

```bash
export MODE=plane   # Dry-run mode for testing rules
export MODE=live    # Production
```

-----

thoughs

```
rule (db entity)
	- uid [int 6 digit]
	- active [bool] - rule engine only picks up the active rule. inactive rule are bounced
	- activatedAt [timestamp, nullable] - populated once the rule activated
	- pair [string] - the symbol of the crypto currency (e.g. SOL-USDT)
	- market [string] - the exchange name (e.g. binance)
	- frequency [int] - seconds delay to match the activators
	- activators_operator [enum: AND, OR]
	- activators [json] - the list of conditions which need to be matched to apply the actions
		Array<
			type: 'price' | string, // symbol price or indicator name
			side: 'lte' | 'gte',
			value: string,
			timeframe: 1m | 3m | 5m | 12m | 15m | 30m | 1h | 4h | 1d,
			
		}>
	- actions [json] - the list of actions applied once the activators 
		Array<{
			type: 'activate' | 'deactivate' | 'buy' | 'sell' | 'notification' | 'alert' | 'run_agent'
			context: <
				'activate' | 'deactivated' => {ruleUid: string}
				'buy' | 'sell' => {
					type: 'limit' | 'market',
					price: string,
					quantity: {
						type: 'fixed' | 'percent',
						value: string
					}
				}
				'notification' | 'alert' => { channel: 'telegram' }
				'run_agent' => {}
			>
		}>
	- deadlines
```

## Architecture

```mermaid
graph TD
    subgraph DP["Data Provider Module"]
        BWS["BinanceWsService<br/><small>WebSocket kline streams</small>"]
        MDS["MarketDataService<br/><small>candle buffers + historical seed</small>"]
        IND["IndicatorService<br/><small>TA-Lib: SMA, EMA, RSI ...</small>"]
        DPS["DataProviderService<br/><small>orchestrates WS + seeding</small>"]
        BWS -- "KlineEvent" --> DPS
        DPS --> MDS
    end

    subgraph RE["Rule Engine Module"]
        RES["RuleEngineService<br/><small>evaluate activators,<br/>dispatch actions</small>"]
    end

    subgraph OM["Order Module"]
        OS["OrderService<br/><small>place & track orders</small>"]
    end

    subgraph NM["Notification Module"]
        NS["NotificationService"]
    end

    subgraph API["API Module"]
        REST["REST Endpoints<br/><small>CRUD rules, orders</small>"]
    end

    subgraph RM["Rule Module"]
        RS["RuleService"]
        RR["RuleRepository"]
        DB[(SQLite)]
        RS --> RR --> DB
    end

    REST -- "rules CRUD" --> RS
    RS -- "onRulesChanged$<br/><small>hot reload</small>" --> RES
    RES -- "initialize() /<br/>reinitialize()" --> DPS
    DPS -- "onMarketUpdate$" --> RES
    RES -- "getClosedCandles()" --> MDS
    RES -- "calculate()" --> IND

    RES -- "onOrderAction$<br/><small>buy / sell</small>" --> OS
    RES -- "onRuleActivation$<br/><small>activate / deactivate</small>" --> RS
    RES -- "onNotificationAction$<br/><small>alert / notification</small>" --> NS

    subgraph SE["Strategy Engine Module"]
        SES["StrategyEngineService<br/><small>trend-pullback strategy,<br/>own WS + candle buffers</small>"]
    end

    subgraph MW["MA Watcher Module"]
        MWS["MaWatcherEngineService<br/><small>MA(7,25,99) crossings,<br/>own WS + candle buffers</small>"]
    end

    SES -- "market orders (auto mode)" --> OS
    MWS -- "activate one-shot rule" --> RS
    REST -- "strategy CRUD" --> SES
    REST -- "ma-watcher CRUD" --> MWS

    BINANCE["Binance Exchange"] -- "WSS kline streams" --> BWS
    BINANCE -- "WSS (dedicated)" --> SES
    BINANCE -- "WSS (dedicated)" --> MWS
    BINANCE -- "REST fetchOHLCV" --> MDS

    style API fill:#e8f4fd,stroke:#4a90d9
    style RM fill:#fdf2e8,stroke:#d9944a
    style DP fill:#e8fde8,stroke:#4ad94a
    style RE fill:#fde8f4,stroke:#d94a90
    style OM fill:#f4e8fd,stroke:#904ad9
    style NM fill:#f0f0f0,stroke:#999,stroke-dasharray: 5 5
    style SE fill:#fdfde8,stroke:#c9c94a
    style MW fill:#e8fdfd,stroke:#4ac9c9
```

### Data pipeline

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
        Note over RE: evaluate activators (AND)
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