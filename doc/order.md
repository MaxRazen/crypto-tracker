# Order Module

Places orders on the exchange, enforces the order limits, tracks fills and keeps the open positions. Orders come from rules, the strategy engine, the WebUI and the AI agent; all of them go through `OrderService`.

Source: `src/order/` · UI: **Orders** tab · API: `/api/orders`

---

## Order lifecycle

```
placeOrder() → saved as 'new' → limits checked → saved as 'pending' → sent to the exchange
                                      ↓                                      ↓
                                  'failed'                 cron (every minute) trackOrder()
                                                                             ↓
                                                     'completed' | 'cancelled' | 'failed'
```

| Status | Meaning |
|--------|---------|
| `new` | Saved locally, not sent yet. Seen only after a crash; the cron submits it. |
| `pending` | Sent, or about to be. Waiting for the exchange to confirm the fill. |
| `completed` | The exchange reports `closed` / `filled`. |
| `cancelled` | Cancelled by us, or the exchange reports `canceled`, `rejected` or `expired`. |
| `failed` | Refused by a limit, insufficient balance, rejected by the exchange, or never reached it. `errorMessage` says which. |

`placeOrder()` submits at once and does nothing outside `MODE=live`. Submits and cancels run one at a time, so each limit check sees the order before it.

### No double orders

- The order is saved as `pending` **before** it is sent, with a `clientOrderId` derived from its `uid`. If the reply is lost or the app dies, `trackOrder()` looks the order up by that id after a minute instead of sending it again. Not found then means it never arrived: `failed`.
- `actionId` (`{ruleUid}-{buy|sell}`): while an order of a rule action is open, the same action does not place another.
- `uid`: the same event is not processed twice.
- Orders placed through the API or MCP carry a `clientOrderId` from the caller; repeating it returns the first order.

### Explicit orders

`POST /api/orders/place` and the MCP tool `place_order` call `placeManualOrder()`. Outside live mode it returns the resolved quantity, notional and limit verdict as a dry run. `POST /api/orders/:uid/cancel` cancels on the exchange and locally; what filled before the cancel is added to the position.

## Quantity and limits

`resolveOrder()` is the single gate in front of the exchange: submit, preview and dry run all use it.

| Side | Balance used | Percent formula |
|------|-------------|-----------------|
| `buy` | Quote asset (e.g. USDT), capped at `ORDER_STAKE` | `(balance / price) * pct` → base units |
| `sell` | Base asset (e.g. SOL) | `balance * pct` → base units |

- A `fixed` quantity is taken literally. A fixed buy worth more than `ORDER_STAKE` fails, except for strategy orders, which are sized by the strategy's `maxPositionQuote`.
- The quantity is rounded to the market's precision. Outside the market's minimum or maximum amount the order fails.
- Orders with `source = agent` are also held to the limits in `AgentPolicyService`, see [ai-manager.md](ai-manager.md#what-the-server-enforces).

## Fills and positions

A partial fill updates `filledQuantity` and leaves the order `pending`. The position changes when the order completes.

- **Buy**: opens a position, or updates quantity and weighted average price of the existing one.
- **Sell**: reduces the position, or closes it if everything was sold.

Known gap: if the *exchange* cancels or expires a partly filled order, the filled part is not added to the position.

## Files

| File | Responsibility |
|------|----------------|
| `order.service.ts` | Lifecycle, limits gate, tracking cron, position updates |
| `agent-policy.service.ts`, `agent.config.ts` | Limits for agent orders and rules (`AGENT_*`) |
| `order.repository.ts`, `position.repository.ts`, `entities/` | Tables `orders` and `positions` (one row per pair) |
| `order.config.ts` | `ORDER_STAKE`: most a buy may spend, default 1000 |
