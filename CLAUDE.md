# Crypto Tracker

Personal crypto trading app for Binance spot. It watches prices, fires user-written rules, runs an MA watcher and an autonomous strategy, and lets an AI agent manage rules and orders over MCP. With `MODE=live` it trades real money.

NestJS 10 + TypeORM/SQLite in `src/`, Vue 3 + Vite + Tailwind in `web/` (separate `package.json`). Node 24, yarn.

## Commands

- `yarn start:dev` (API), `make runweb` (WebUI on :5173)
- `yarn test`, `yarn test:e2e`, `yarn --cwd web test`
- `yarn build`, `yarn --cwd web build` (the web build also type-checks)
- `make lint` formats and rewrites files
- `make gen:api` regenerates `web/src/api/gen` (do not edit by hand); needs the API running with `SWAGGER_UI=true`

## Rules

- REST and MCP share the service layer. Validation and order limits belong there, not in `src/api/`.
- The rule engine, MA watcher and strategy engine are independent, each with its own Binance connection. Keep them that way.
- TypeORM `synchronize` is on in production: an entity change alters the live database on deploy.
- A new env var goes into `.env.example` and into the compose file in `../hexnet-deployment`.

## Deployment

Hosted on a single small VPS shared with other services: keep memory and CPU use low, and do not add services such as Redis or Postgres without asking. A push to `main` builds the image; the Compose + Traefik setup is in `../hexnet-deployment` (service `crypto`). Steps: README, "Deployment".

## Docs

Read only the one the task needs, and update it when the behaviour it describes changes.

- `doc/architecture.md`: modules and how they connect
- `doc/rule-engine.md`: rule shape, activators, actions, evaluation
- `doc/order.md`: order lifecycle, limits, positions
- `doc/ma-watcher.md`: MA crossings that activate rules
- `doc/strategy-engine.md`: autonomous strategy, backtesting
- `doc/ai-manager.md`: AI agent, MCP, tokens, scheduled runs, limits
- `doc/ai-manager-prompt.md`: starting prompt for the agent
- `README.md`: setup, auth, modes, roadmap
