# BTCUSD Worker: End-to-End Process

This document describes what the app currently does, from configuration and first request through scheduled swing-entry placement and protective-stop management.

## 1. Configure and run the app

The Cloudflare Worker entrypoint is `src/index.js`. It reads non-secret service URLs from [`wrangler.jsonc`](./wrangler.jsonc):

- `DELTA_REST_API_URL` supplies BTCUSD ticker and candle history.
- `DELTA_PUBLIC_WS_URL` supplies the public BTCUSD market-data WebSocket.
- `DELTA_ORDER_API_URL` supplies production order placement, cancellation, and stop updates.

Credentials are Worker secrets, not checked-in configuration values:

- `ADMIN_TOKEN` protects the admin login and order API.
- `DELTA_API_KEY` authenticates requests from the Worker to the order gateway.
- `DELTA_WS_RELAY_TOKEN` authenticates the private-order-event relay.

For local development, create an ignored `.dev.vars` file with those values, then run:

```bash
npm install
npm run dev
```

For Cloudflare, configure the secrets with `npx wrangler secret put SECRET_NAME` and deploy with `npm run deploy`.

## 2. A scheduled trigger starts the feed

The Worker has a Cloudflare Cron Trigger configured to run once per minute (`* * * * *`). After deployment, the next cron run calls an internal `/start` route on the BTCUSD Durable Object. That route runs `ensureConnected()`, which bootstraps the ticker, refreshes the current stop-management candles, opens the public WebSocket, and schedules the Durable Object alarm. It then scans completed 24-hour candle history for both automatic-entry strategies. This happens even when no browser is open; expect startup and the first scan on the next scheduled minute, not exactly at deploy time.

The alarm and recurring cron trigger keep reconnect and candle-refresh work active. The feed can then broadcast to connected SSE clients.

## 3. A browser subscribes to the live feed

1. A browser opens `/` and the page creates an `EventSource` for `/events`.
2. The Worker routes `/events` to the single BTCUSD Durable Object, named `btc-usd`.
3. The Durable Object sends the latest known price immediately and calls `ensureConnected()` as a fallback if the scheduled trigger has not started the feed yet.
4. If its cached price is missing or stale, it fetches the latest BTCUSD ticker from Delta REST.
5. It opens the public Delta WebSocket and subscribes to BTCUSD `trades` and `ticker` channels.
6. Trade messages update LTP and the in-memory 1-minute/15-minute candles. Ticker messages update mark price.
7. New price snapshots are broadcast to connected browsers over SSE.

The Worker still does not run as an always-on server; the Cron Trigger periodically wakes it and asks the Durable Object to maintain the feed. WebSocket disconnects are retried.

Other market-data routes work separately:

- `/api/ltp` returns the latest cached price and starts the feed if needed.
- `/api/candles` fetches recent 1-minute candles directly from Delta REST.
- `/api/liquidity-swings` fetches candles and calculates liquidity swings.
- `/candles` displays the candle and swing data.

## 4. The scheduled scan places duplicate-safe swing entries

For each enabled strategy, the scheduled scan selects the newest unbroken swing high above current BTCUSD LTP and the newest unbroken swing low below it. The scan uses completed candles, and skips placement if candle history, configured order size, or a fresh LTP is unavailable. `AUTO_ENTRY_15M14_ENABLED` controls 15m/14 automatic entries and is currently `"false"`; set it to `"true"` in `wrangler.jsonc` and deploy to re-enable. While disabled, the scanner skips new 15m/14 entries and attempts to cancel their pending automatic entry orders. Manual live-order buttons and protective-stop management are unaffected.

Each buy order is a stop-limit at the swing high with a limit 10 points above the trigger. Each sell order is a stop-limit at the swing low with a limit 10 points below. Order size comes from `DELTA_ORDER_SIZE`. The client ID is deterministic from the strategy, side, and pivot timestamp, so a swing is only attempted once.

Before any gateway POST, the Durable Object atomically claims and persists the client ID in `exchange_order_attempts`. Repeated scans use that ledger and do not resubmit the same swing. If the newest active swing changes, a level becomes broken, or its strategy is disabled, its pending order is cancelled. If cancellation cannot be confirmed, the attempt and error remain recorded, but the scanner continues with the newly selected swing; the old order may remain live alongside the replacement. An uncertain submission is not retried automatically. A canceled or rejected swing is not retried.

An operator may also sign in at `/login` and explicitly call the protected `POST /api/exchange/orders` endpoint. This endpoint requires a unique `client_order_id`; replaying that ID returns HTTP 409 without sending another request. Use a `1m14_<digits>` or `15m14_<digits>` ID if the fill should be eligible for automatic protective-stop handling. `DELTA_ORDER_SIZE` sets the allowed size. The entry uses `reduce_only: false`; protective stops use `reduce_only: true`.

The Worker forwards each newly claimed order to `DELTA_ORDER_API_URL` using the `DELTA_API_KEY` secret in the `x-api-key` header. A successful placement response means the gateway accepted the order; it does not mean the order filled.

## 4a. SMC strategy signal-only test

When `SMC_SIGNAL_TEST_ENABLED` is `"true"`, the scheduled scan evaluates a separate 15m-bias/1m-entry setup but does not submit orders:

1. The 15m bias is bullish when the two latest confirmed 14-pivot highs and lows are both higher, bearish when both are lower, and otherwise neutral.
2. On 1m candles, it looks for a 14-pivot liquidity sweep (wick through the level and close back inside).
3. After the sweep, a 1m/2 internal pivot must be broken by a candle close in the bias direction (MSS).
4. A directional three-candle FVG must form on or after the MSS. A signal is recorded only when the latest completed 1m candle retests its 50% midpoint without invalidating the gap.
5. The simulated entry is the FVG midpoint. The stop is 10 points beyond the sweep extreme. The target is the nearer of 2R or the next unbroken opposing 1m/14 swing.

Only one signal is recorded per FVG (side, formation time, and boundaries); later retests of that same FVG are ignored. The SQLite `smc_test_signals` table stores signals with `signal_only` status and is visible in the admin database browser. No order size is used; changing this test to live execution requires a separate implementation and validation of limit-entry, structural-stop, and take-profit behavior.

## 5. A separate service relays private order events

The Worker does not connect to Delta's private order WebSocket. A separate service that owns that connection must forward raw `orders` events to:

```text
POST /api/webhooks/delta/order-updates
Authorization: Bearer <DELTA_WS_RELAY_TOKEN>
Content-Type: application/json
```

The Worker checks the relay token, JSON body, event type, order state, product, size, and client ID. The relay endpoint is limited to 64 KiB. No valid relay event means no automatic initial stop is created.

## 6. The Worker places an initial protective stop after a qualifying fill

For a filled entry, the Worker proceeds only when the event is closed/filled, has positive `filled_size`, has `reduce_only: false`, uses product `27`, and has a `client_order_id` beginning with `1m14_` or `15m14_`.

1. It identifies the strategy from the client ID and finds the 1-minute or 15-minute candle containing the entry timestamp.
2. It uses the event's average fill price and that candle's low/high to calculate the initial stop:
   - `1m/14`: uses the candle extreme, capped at 0.10% adverse distance.
   - `15m/14`: uses the candle extreme.
   - Both keep at least 0.05% distance from entry.
   - If the candle cannot be loaded, uses a fallback exactly 0.05% adverse from the average fill price.
3. It submits a new stop-limit order using `POST /api/delta-prod/orders`:

```json
{
  "product_id": 27,
  "size": "<filled size>",
  "side": "sell",
  "order_type": "limit_order",
  "stop_order_type": "stop_loss_order",
  "stop_price": "<calculated trigger>",
  "limit_price": "<trigger plus/minus 10 points>",
  "stop_trigger_method": "last_traded_price",
  "time_in_force": "gtc",
  "reduce_only": true,
  "client_order_id": "sl_<entry-order-id>"
}
```

For a long entry, the protective order side is `sell` and its limit price is 10 points below the stop trigger. For a short entry, the side is `buy` and its limit is 10 points above the trigger.

4. Before posting, the Worker claims the `sl_<entry-order-id>` client ID in the durable order-attempt ledger. A repeated fill event cannot submit the same stop again. If a prior attempt is confirmed successful but its protective-stop state row is missing, a repeated event reconstructs that state from the recorded response without another POST.
5. If the gateway outcome is uncertain, the attempt is not retried automatically; reconcile it against the exchange before taking manual action.

## 7. Live prices and candle closes drive trailing updates

Once an active protective stop is recorded:

1. Each live trade updates the in-memory candles and recalculates the desired protective stop.
2. For `15m/14`, the stop moves to breakeven at +0.50% favorable movement, then trails 0.50% behind the best price after +0.90%.
3. For `1m/14`, it locks +0.05% from entry at +0.15% favorable movement to account for the specified 0.05% charge, enables completed-candle trailing at +0.40%, and locks +0.85% from entry once favorable movement reaches +1.00%.
4. A completed 1-minute or 15-minute candle may tighten a candle-trailing stop. A stop is never intentionally loosened.
5. When a tighter target is due, the Worker sends `PUT /api/delta-prod/orders` with the stop order ID, product ID, size, trigger price, and limit price. The limit offset is 10 points in the stop order's direction: above trigger for a buy stop, below for a sell stop.
6. The update is sent at most once per second per position. A crossed target may be rebased 0.02% beyond current LTP only if that still tightens the active stop. This is not a guaranteed market exit.
7. After a successful response for the matching stop order ID, the stored stop price is updated. Failed updates are logged and retained for review; the same failed target is not immediately retried.

## 8. A stop fills and tracking closes

The relay forwards the stop order's fill event. The Durable Object matches its order ID against the recorded stop ID, marks that protective-stop row closed, and removes it from the in-memory active-stop set. The match is by recorded order ID, so it works whether the gateway's fill event reports `reduce_only: true` or `false`.

## 9. Persistence, monitoring, and limits

- Order attempts and protective-stop state are stored in the Durable Object's SQLite database.
- The protected `/database` page lets an authenticated operator inspect order-attempt records. Those ledger rows cannot be deleted because they enforce duplicate prevention. Protective-stop records are stored in SQLite but are not listed in the admin table browser.
- The Worker does not reconcile account positions, detect manual exits independently, or place a market order to guarantee an exit. Uncertain POST outcomes are deliberately not retried; they require exchange-side reconciliation.
- Existing paper-trading tables may remain in SQLite, but paper routes and simulated trading are inactive.
- The configured production gateway and product ID are production trading settings. Requests can place real orders; local dry-run/build commands do not call the order API.
