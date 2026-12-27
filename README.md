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
- [x] Backtesting harness (`yarn backtest`)
- [ ] Exchange-side stop-loss orders for strategy positions

## Documentation

| Doc | Contents |
|-----|----------|
| [`doc/architecture.md`](doc/architecture.md) | Modules, the three engines, how they connect |
| [`doc/rule-engine.md`](doc/rule-engine.md) | Rules: shape, behaviour, data pipeline |
| [`doc/order.md`](doc/order.md) | Orders: lifecycle, limits, fills, positions |
| [`doc/ma-watcher.md`](doc/ma-watcher.md) | MA watcher: crossings, rule bridge, usage walkthrough |
| [`doc/strategy-engine.md`](doc/strategy-engine.md) | Strategy engine: rationale, state machine, modes, sizing, backtesting, limitations |
| [`doc/ai-manager.md`](doc/ai-manager.md) | AI agent over MCP: setup, scheduled runs, limits, design decisions |
| [`doc/ai-manager-prompt.md`](doc/ai-manager-prompt.md) | Starting prompt for the agent |

## WebUI

The WebUI is a Vue 3 SPA in `web`, served by NestJS in production.

### Development

```bash
yarn install && yarn --cwd web install
cp .env.example .env   # set BINANCE_API_KEY / BINANCE_API_SECRET: the app does not start without them

# Terminal 1: NestJS API
yarn start:dev

# Terminal 2: Vite dev server (proxies /api to NestJS on port 3333, the PORT in .env.example)
make runweb
```

Open http://localhost:5173 for the WebUI.

### Production

```bash
yarn --cwd web build
yarn build
yarn start:prod
```

The SPA is served at `/` by the NestJS server (`PORT`, default 3000). The Docker image does both builds.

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
| `plane` | WebSocket subscribed, rules evaluated and deactivated when they fire; orders and notifications are only logged |
| `live`  | Full functionality, production mode |

```bash
export MODE=plane   # Dry-run mode for testing rules
export MODE=live    # Production
```

## Deployment

The app runs on a single small VPS, together with the other Hexnet services. The setup is in the `hexnet-deployment` repository, checked out next to this one: Docker Compose behind Traefik (TLS), service `crypto`, at `crypto.hexnet.cc`.

1. A push to `main` builds `ghcr.io/maxrazen/hexnet-crypto:latest` (`.github/workflows/deploy.yml`). Nothing is built on the VPS.
2. On the VPS, in the deployment directory: `make pull && make up`.

- The container gets only the env vars listed under `crypto.environment` in `docker-compose.yml`, filled from `CRYPTO_*` in `.env`. A new env var has to be added there too.
- The SQLite file is in the mounted `./data`. Back it up before deploying an entity change: the schema is altered on start.
