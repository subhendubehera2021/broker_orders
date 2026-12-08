# BTCUSD Worker: End-to-End Process

This document describes what the app currently does, from configuration and first request through order placement and protective-stop management. The Worker does not create strategy entries automatically.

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

The Worker has a Cloudflare Cron Trigger configured to run once per minute (`* * * * *`). After deployment, the next cron run calls an internal `/start` route on the BTCUSD Durable Object. That route runs `ensureConnected()`, which bootstraps the ticker, refreshes the current stop-management candles, opens the public WebSocket, and schedules the Durable Object alarm. This happens even when no browser is open; expect startup on the next scheduled minute, not exactly at deploy time.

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

## 4. An operator explicitly places an entry order

The app does not calculate swing entries, submit automatic entries, or turn candle levels into orders. An operator must explicitly call the protected `POST /api/exchange/orders` endpoint.

1. Sign in at `/login` with `ADMIN_TOKEN`. The Worker sets an HttpOnly session cookie.
2. Submit an order with that authenticated session.
3. The Worker validates the order. The current supported production product is BTCUSD product `27`, with a maximum size of `1` contract. The accepted order fields include `side`, `order_type`, `stop_order_type`, `stop_price`, `limit_price`, `stop_trigger_method`, `time_in_force`, and `reduce_only`; `client_order_id` is optional.
4. To enable the automatic protective-stop flow after a fill, use a client ID like `1m14_<unix-milliseconds>` or `15m14_<unix-milliseconds>`. Replace the placeholder with digits.
5. The Worker forwards the validated JSON to `DELTA_ORDER_API_URL` with the `DELTA_API_KEY` secret in the `x-api-key` header. It records the attempt in SQLite before sending it and returns an attempt ID.
6. A successful placement response means the gateway accepted the order; it does not mean the order filled.

The entry order uses `reduce_only: false`. This is separate from the protective stop, which uses `reduce_only: true`.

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
   - `1m/14`: uses the candle extreme, capped at 0.20% adverse distance.
   - `15m/14`: uses the candle extreme.
   - Both keep at least 0.05% distance from entry.
3. It submits a new stop-limit order using `POST /api/delta-prod/orders`:

```json
{
  "product_id": 27,
  "size": 1,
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

4. If the gateway confirms success and returns the new stop order ID, the Worker records the entry ID, stop ID, size, entry price, stop price, and trailing state in Durable Object SQLite.
5. If the gateway accepts the stop but the Worker cannot persist its record, check the exchange order directly before retrying; an unrecorded stop cannot be managed by the Worker.

## 7. Live prices and candle closes drive trailing updates

Once an active protective stop is recorded:

1. Each live trade updates the in-memory candles and recalculates the desired protective stop.
2. For `15m/14`, the stop moves to breakeven at +0.50% favorable movement, then trails 0.50% behind the best price after +0.90%.
3. For `1m/14`, it moves to breakeven at +0.20%, enables completed-candle trailing at +0.40%, and locks +0.85% from entry once favorable movement reaches +1.00%.
4. A completed 1-minute or 15-minute candle may tighten a candle-trailing stop. A stop is never intentionally loosened.
5. When a tighter target is due, the Worker sends `PUT /api/delta-prod/orders` with the stop order ID, product ID, size, trigger price, and limit price. The limit offset is 10 points in the stop order's direction: above trigger for a buy stop, below for a sell stop.
6. The update is sent at most once per second per position. A crossed target may be rebased 0.02% beyond current LTP only if that still tightens the active stop. This is not a guaranteed market exit.
7. After a successful response for the matching stop order ID, the stored stop price is updated. Failed updates are logged and retained for review; the same failed target is not immediately retried.

## 8. A stop fills and tracking closes

The relay forwards the stop order's fill event. The Durable Object matches its order ID against the recorded stop ID, marks that protective-stop row closed, and removes it from the in-memory active-stop set. The match is by recorded order ID, so it works whether the gateway's fill event reports `reduce_only: true` or `false`.

## 9. Persistence, monitoring, and limits

- Order attempts and protective-stop state are stored in the Durable Object's SQLite database.
- The protected `/database` page lets an authenticated operator inspect order-attempt records. Protective-stop records are stored in SQLite but are not listed in the admin table browser.
- The Worker does not reconcile account positions, detect manual exits independently, or place a market order to guarantee an exit.
- Existing paper-trading tables may remain in SQLite, but paper routes and simulated trading are inactive.
- The configured production gateway and product ID are production trading settings. Requests can place real orders; local dry-run/build commands do not call the order API.
