# AI manager — runbook

An external AI agent connects to the app over MCP, reviews rules and orders, edits rules and places or cancels orders. The server, not the agent's prompt, enforces the limits. Why it is built this way: [Design decisions](#design-decisions).

## Set up

1. Set the limits in `.env` (all listed in `.env.example`) and restart. On the VPS they also have to be listed in the compose file, see [Deployment](../README.md#deployment). `AGENT_ENABLED` defaults to off, so a fresh install lets the agent read and nothing else.
2. Create a token under **New agent token** on the Agent page, or with your web login over the API (which also lets you choose how long it is valid). The token is shown once.

   ```bash
   WEB=$(curl -s localhost:3333/api/auth/login -H 'Content-Type: application/json' \
     -d '{"username":"admin","password":"…"}' | jq -r .access_token)

   curl -s localhost:3333/api/auth/agent-tokens -H "Authorization: Bearer $WEB" \
     -H 'Content-Type: application/json' \
     -d '{"name":"nightly-review","scopes":["read"],"expiresIn":"90d"}' | jq -r .token
   ```

   Scopes: `read`, `rules:write`, `orders:write`. Agent tokens work for `/mcp` and the two `/api/agent/runs` endpoints only. Tools outside a token's scopes are not listed to the agent. List tokens with `GET /api/auth/agent-tokens`, revoke one with `DELETE /api/auth/agent-tokens/<jti>` (immediate). The same endpoints are in Swagger at `/api` when `SWAGGER_UI=true`.
3. Connect a client. Any MCP client that supports Streamable HTTP with a bearer header works.

   ```bash
   claude mcp add --transport http crypto-tracker http://localhost:3333/mcp \
     --header "Authorization: Bearer <token>"
   ```

   ```json
   {
     "mcpServers": {
       "crypto-tracker": {
         "type": "http",
         "url": "http://localhost:3333/mcp",
         "headers": { "Authorization": "Bearer <token>" }
       }
     }
   }
   ```
4. Open **Agent** in the WebUI and write the prompt. [ai-manager-prompt.md](ai-manager-prompt.md) is a starting point. Placeholders are filled in each time the agent reads the prompt:

   | Placeholder | Value |
   |-------------|-------|
   | `{{now}}` | Current time, ISO, UTC |
   | `{{lastRun}}` | When the previous run started, ISO, UTC; `never` on the first run. Can be passed as `since` to `get_overview`, `get_activity` and `list_orders` |
   | `{{balance:USDT}}` | Free balance of the asset; `0` if there is none, `unavailable` if the exchange does not answer |
   | `{{stake}}` | `ORDER_STAKE`, the most a buy may spend, in USDT. Agent orders are also held to `AGENT_MAX_ORDER_NOTIONAL` |
   | `{{activity:10}}` | The latest notes from the Activity panel (1–100), newest first, one `time actor: note` each, inside `<activity>` |
   | `{{event_log:10}}` | The latest entries of the [audit trail](#audit) (1–100), newest first, one line each, inside `<event_log>`. Leaves out tool results and the previous version of an edited rule; `get_activity` returns them |

   A prompt with any other `{{…}}` is not saved.

## Scheduled runs

The backend decides when a run is due; a script on the host starts the container. The app itself has no access to Docker.

A run starts from one of three slots. The first two are set on the Agent page or by the agent with `schedule_run`:

- **Cron**: 5 fields, UTC. Recurring.
- **One-off**: a single datetime on top of the cron.
- **Asked for by a rule**: set when a rule with the `run_agent` action fires.

### Rules that start the agent

Add the `run_agent` action to a rule, in the WebUI or over MCP. When the rule fires:

- If no run is planned within the next 5 minutes, one is set for a minute from now.
- If a run is in progress, the follow-up is set for 10 minutes from now, unless one is already planned before that.
- Otherwise the run already planned answers the rule.

The cron and one-off slots are left as they are. The next run to start, whatever started it, gets the rules that fired since the previous one: `get_prompt` returns them as `triggeredBy` (rule uid, pair, conditions, price, time).

While scheduled runs are off the action does nothing except log a warning. The rule is still spent. It works in `MODE=plane`, and the `AGENT_ENABLED` kill switch does not stop it, just as it does not stop the cron.

Only the WebUI can switch scheduled runs on or off. Off by default. What was missed while off is not caught up; after host downtime there is one catch-up run.

Install the runner on the host, next to the `.env` of the codex-runner image:

1. Copy `scripts/run-agent.sh` into that directory. It needs `curl` and `jq` on the host.
2. Add to `.env`:

   ```
   CRYPTO_TRACKER_URL=https://crypto.example.com
   CRYPTO_TRACKER_TOKEN=<agent token>
   AGENT_IMAGE=ghcr.io/<owner>/<repo>
   ```
3. Create `crypto.config.toml` there, readable by UID 1000 (`chmod 644`):

   ```toml
   [mcp_servers.crypto-tracker]
   url = "https://crypto.example.com/mcp"
   bearer_token_env_var = "CRYPTO_TRACKER_TOKEN"
   required = true
   default_tools_approval_mode = "approve"
   ```
4. Add to the crontab of a user that may run Docker:

   ```
   * * * * * /opt/agent/run-agent.sh
   ```

Every minute the script calls `POST /api/agent/runs/claim`. On `200` it calls `get_prompt` itself and starts the container with the result as the agent's first message. If that fails (for example, `jq` is missing), the agent is told to call `get_prompt`, as a client without the script does. Runs never overlap and are stopped after 30 minutes. The script reports the end of every run; without that report the backend takes a run to be in progress for 31 minutes. After an update of `scripts/run-agent.sh`, copy it to the host again. If the container does not start or exits with an error, its output appears under **Failed runs**. A failed run is not repeated until the next scheduled time.

On the Agent page, "waiting for runner" next to a time means it is due but not picked up: the script is not running, or a previous run is still in progress.

## What the server enforces

| Limit | Env var | Default |
|-------|---------|---------|
| Kill switch | `AGENT_ENABLED` | off |
| Pair allowlist; set but empty = none | `AGENT_PAIRS` | SOL, XRP, ETH, GRAM and BTC, each `-USDT` |
| Max notional per order | `AGENT_MAX_ORDER_NOTIONAL` | 100 |
| Max open agent orders | `AGENT_MAX_OPEN_ORDERS` | 3 |
| Market orders | `AGENT_ALLOW_MARKET_ORDERS` | allowed |

- Order limits are checked in `OrderService` right before an order is sent to the exchange, so they also cover orders fired later by a rule. A refused order is stored as `failed` with the reason.
- An order counts as the agent's when the agent placed it, or when it comes from a rule with `source = agent`. A rule becomes `agent` when the agent creates it, updates it or arms it. An agent rule cannot arm a rule that is not an agent rule.
- Market orders are valued at the exchange ticker price, limit orders at their limit price. A limit sell below the market is valued at the ticker price, because that is about what it fills at.
- There is no limit on the agent's total per day or on its number of rules.
- The agent can delete only its own rules (`source = agent`); others it can deactivate.
- A rule marked **Locked** (toggle in the rule form) cannot be changed, armed, disarmed or deleted by the agent, nor targeted by its rules.
- With the kill switch off, every write tool is refused and agent-sourced orders fail at placement. Read tools and notes keep working; `schedule_run` is refused.
- Outside `MODE=live` nothing reaches the exchange: `place_order` returns the resolved quantity, notional and limit verdict as a dry run.
- The notional limit is in the quote currency of each pair. Keep the allowlist to one quote currency.

Independent of the agent, a buy with a fixed quantity fails if its notional exceeds `ORDER_STAKE`. Strategy orders are exempt: they are sized by the strategy's `maxPositionQuote`.

## Notes

The **Activity** list on the Agent page holds notes from you (`user`) and the agent (`agent`), for sharing context between runs. The agent sees the latest 6 in `get_overview` and adds one with `write_note`. Only you can edit or delete them. This is separate from the audit trail below.

## Audit

`GET /api/activity?since=<ms>&kinds=agent_action` returns the trail, newest first. Kinds: `rule_triggered`, `order_status`, `rule_edit` (yours, from the WebUI), `agent_action` (tool, arguments, reason, outcome `ok` / `denied` / `error`, result) and `journal` (old notes, no longer written). Every agent write is also sent to Telegram in live mode.

## Tools

Definitions and descriptions are in `src/api/mcp/mcp.service.ts`; the agent gets them from the server.

| Scope | Tools |
|-------|-------|
| `read` | `get_prompt`, `get_overview`, `list_rules`, `get_rule`, `list_orders`, `get_market_snapshot`, `get_candles`, `get_indicators`, `get_activity`, `validate_rule`, `preview_order`, `write_note`, `schedule_run` |
| `rules:write` | `create_rule`, `update_rule`, `set_rule_active`, `delete_rule` |
| `orders:write` | `place_order`, `cancel_order` |

The strategy engine and the MA watcher are visible in `get_overview` but cannot be changed.

## Design decisions

- **MCP inside the app, not a separate service.** Any agent can attach with a URL and a header, and there is one deployment. The tools are shaped around a review run, not a copy of the REST API.
- **The MCP layer is thin.** Rule validation, order limits and placement are in the services that REST uses too, so no path bypasses them. Keep it that way when adding a tool. Only checks that concern the agent alone are in `McpService`: locked rules, the kill switch for writes, the pair allowlist for rules.
- **Limits are checked when an order is sent, not when a tool is called.** Otherwise a rule the agent wrote could later place an order outside them.
- **The agent has its own token, not your login.** Its actions can be scoped, audited and revoked separately, and a scheduled client needs a token that outlives `JWT_EXPIRES_IN`. Tokens are registered by `jti` so that they can be revoked; the token itself is not stored.
- **Stateless HTTP, hand-written JSON-RPC.** One JSON response per POST, no sessions, no stream to keep alive. Only `initialize`, `ping` and tools are supported; move to the official SDK if resources, prompts or streaming are needed.
- **`update_rule` requires the `updatedAt` last read**, so the agent cannot overwrite an edit you made in between.
- **`place_order` requires a `clientOrderId`**, so a retry returns the first order instead of placing a second.
- **Refusals are written for the agent to act on**: which limit was hit.

## Rollout

1. `read` token: the agent advises through its notes only. Read them for a few days.
2. Add `rules:write` and `orders:write` with `MODE=plane`: writes are real for rules, dry-run for orders.
3. `MODE=live` with `BINANCE_SANDBOX=true`.
4. Live, with small caps.

Before exposing `/mcp` beyond localhost: put TLS and rate limiting in front (neither is built in; on the VPS Traefik does both: per IP, `/mcp` 120 requests a minute with bursts of 50, login 5 a minute), and use a strong `JWT_SECRET` — anyone who knows it can forge tokens.

## Not built yet

- Token management and the audit trail in the WebUI. Use the endpoints above.
- Limits editable at runtime: they are env vars, so changing one needs a restart. To stop an agent immediately, revoke its token.
- Propose-and-approve mode: `place_order` creates a proposal, Telegram notifies you, you approve in the WebUI.
- Tools for the strategy engine and the MA watcher.
- A backtest tool, so that the agent can test a parameter change before applying it.
