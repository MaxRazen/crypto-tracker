# Architecture

One NestJS process: REST API, WebSocket gateway (`/api/ws`), MCP server (`/mcp`), the three engines and the built WebUI. State is a single SQLite file, accessed through TypeORM.

- Modules talk through `EventService` (RxJS subjects, in memory). What has to survive a restart is written to the database; `ActivityService` keeps the history.
- `src/api/` is the outer layer: controllers, DTOs and the MCP tools. Rule validation, order limits and order placement live in the services below it, so REST and MCP cannot bypass them.
- The schema is managed by TypeORM `synchronize: true`, in production too: changing an entity changes the live database on the next start.

## The three engines

The app runs three independent engines side by side. Each owns a **dedicated** Binance WS connection and candle buffers, so reloading one never disturbs the others:

| Engine | Style | Execution |
|--------|-------|-----------|
| Rule engine | Manual — static threshold rules you author | Rule actions (buy/sell/notify/chain) |
| MA watcher | Semi-manual — MA(7,25,99) crossings supply timing | Re-activates your pre-made one-shot rules |
| Strategy engine | Autonomous — full trend-pullback strategy | `signal` (virtual) or `auto` (real orders, live mode only) |

## Modules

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
        NS["NotificationService<br/><small>Telegram</small>"]
    end

    subgraph AG["AI agent"]
        MCP["McpService<br/><small>POST /mcp, agent token</small>"]
        AS["AgentService<br/><small>prompt, notes, run schedule</small>"]
        POL["AgentPolicyService<br/><small>limits for agent orders</small>"]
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

    MCP -- "rule tools" --> RS
    MCP -- "order tools" --> OS
    MCP --> AS
    OS -- "checks agent orders" --> POL
    RES -- "onRuleTriggered$<br/><small>run_agent</small>" --> AS

    BINANCE["Binance Exchange"] -- "WSS kline streams" --> BWS
    BINANCE -- "WSS (dedicated)" --> SES
    BINANCE -- "WSS (dedicated)" --> MWS
    BINANCE -- "REST fetchOHLCV" --> MDS

    style API fill:#e8f4fd,stroke:#4a90d9
    style RM fill:#fdf2e8,stroke:#d9944a
    style DP fill:#e8fde8,stroke:#4ad94a
    style RE fill:#fde8f4,stroke:#d94a90
    style OM fill:#f4e8fd,stroke:#904ad9
    style NM fill:#f0f0f0,stroke:#999
    style SE fill:#fdfde8,stroke:#c9c94a
    style MW fill:#e8fdfd,stroke:#4ac9c9
```

The path of a price tick through the rule engine: [rule-engine.md](rule-engine.md#data-pipeline).
