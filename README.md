# BTCUSD LTP on Cloudflare

A Cloudflare Worker and Durable Object that receives BTCUSD ticker updates from Delta Exchange, broadcasts them over Server-Sent Events (SSE), serves candle/liquidity-swing data, automatically places duplicate-safe swing entries, accepts explicit production orders, and manages protective stops for eligible filled orders.

## Local development

```bash
npm install
npm run dev
```

## Source layout

- [`APP_PROCESS.md`](./APP_PROCESS.md) walks through the full request, order, relay, and protective-stop lifecycle.
- `src/index.js` is the Worker entrypoint and HTTP router.
- `src/durable-objects/btc-ltp.js` owns the BTCUSD feed, SQLite state, order events, and protective-stop lifecycle.
- `src/services/market-data.js` loads candles and calculates liquidity-swings responses.
- `src/lib/core.js` contains shared configuration, validation, authentication, and order/stop helpers.
- `src/pages/` contains the home, candles, login, and database HTML pages.

The live LTP UI is at `/`, the candle table at `/candles`, the database login at `/login`, and the protected SQLite browser at `/database`. Candle JSON is available at `/api/candles`, liquidity swings at `/api/liquidity-swings`, live price JSON at `/api/ltp`, and the SSE stream at `/events`. Paper-trading routes are not part of this Worker.

The home page shows the latest unbroken high and low liquidity swings for 1m/14 and 15m/14, along with API errors collected in Durable Object memory (up to 500 recent entries). Error history is volatile and may be lost when the Durable Object restarts. Clearing it requires an active admin session; sign in through `/database` first.

The service endpoints are Worker vars in `wrangler.jsonc`: `DELTA_REST_API_URL` for candle history and ticker REST calls, `DELTA_PUBLIC_WS_URL` for the public market-data socket, and `DELTA_ORDER_API_URL` for order and protective-stop requests. `DELTA_ORDER_SIZE` sets the fixed contract count for new orders; if a request includes `size`, it must match this setting. Protective stops use the actual filled size. These values are not secrets; API credentials remain in Worker secrets. The order URL defaults to the Brinto Delta production gateway.

A Cloudflare Cron Trigger runs every minute, starts/maintains the Durable Object's live market feed, and scans enabled automatic-entry strategies, even when no browser is connected. `AUTO_ENTRY_15M14_ENABLED` in `wrangler.jsonc` controls automatic 15m/14 entries; it is currently `false`. Setting it to `"true"` and deploying re-enables that strategy. Disabling it skips new automatic 15m/14 entries and makes the scanner attempt to cancel its pending automatic entries. Manual UI orders and protective-stop management remain available. The feed also starts on demand when `/events` or `/api/ltp` is requested; only the scheduled `/start` route scans and submits automatic entries.

`SMC_SIGNAL_TEST_ENABLED` enables a separate signal-only SMC test, currently `true`. It uses confirmed 15m/14 structure for bias, a 1m/14 liquidity sweep, a 1m/2 structure shift, and a 50% three-candle FVG retest. The simulated entry is the FVG midpoint, the stop is 10 points beyond the sweep extreme, and the target is the nearer of 2R or the next unbroken opposing 1m swing. Only one signal is recorded per FVG; later retests of an already signaled FVG are ignored. Signals are stored in SQLite as `signal_only` rows; this test never submits orders or reads `DELTA_ORDER_SIZE`. View them in **SQLite data → SMC test signals**.

## Order and protective-stop APIs

The scheduled scan chooses the newest unbroken high above LTP for a buy stop-limit and the newest unbroken low below LTP for a sell stop-limit for each enabled strategy. It uses `DELTA_ORDER_SIZE` and a 10-point limit-price buffer. Each swing gets a deterministic `client_order_id` and a durable SQLite attempt record before the gateway POST. Repeated scans never resubmit an attempted swing. A stale pending order is cancelled when its level is broken, its strategy is disabled, or it is no longer the latest active swing. If cancellation fails or is uncertain, the scanner still proceeds with the newly selected swing; the old order may remain live alongside the replacement. An uncertain submission is not retried automatically.

The live price page also provides a **Place live order** button for each latest unbroken swing. It requires an admin session and explicit browser confirmation, uses the Worker-configured size and the same 10-point stop-limit buffer, and reuses the swing's deterministic client order ID so an order already attempted by the scheduled scan is not sent again.

The protected `POST /api/exchange/orders` endpoint also forwards validated BTCUSD orders to `DELTA_ORDER_API_URL`, using the `DELTA_API_KEY` Worker secret as the gateway's `x-api-key`. It accepts production product 27 and the sample's limit `stop_loss_order` fields: `side`, string `stop_price`/`limit_price`, `last_traded_price`, `gtc`, and boolean `reduce_only`. The `size` sent to the gateway is taken from `DELTA_ORDER_SIZE`; a request may omit `size`, or include the configured value. `client_order_id` is required and limited to 64 characters; reuse returns HTTP 409 without sending another order. For protective-stop handling, use an ID such as `1m14_<digits>` or `15m14_<digits>`. `product_symbol` and `post_only` are not required or forwarded. Each placement attempt is recorded in the protected database browser's **Order attempts** table (`exchange_order_attempts`). The API key is never stored, and responses include an `x-order-attempt-id` header.

The Worker does not open Delta's private order WebSocket. A server with the private connection forwards raw `orders` events to `POST /api/webhooks/delta/order-updates`. Configure `DELTA_WS_RELAY_TOKEN` and `DELTA_API_KEY` as Worker secrets. If you previously configured `DELTA_DEMO_API_KEY`, set the secret under its new name with `npx wrangler secret put DELTA_API_KEY`. Send `Authorization: Bearer <token>` and `Content-Type: application/json`; payloads are limited to 64 KiB. Example:

```sh
curl -X POST "https://<worker-domain>/api/webhooks/delta/order-updates" \
  -H "Authorization: Bearer <relay-token>" \
  -H "Content-Type: application/json" \
  --data-binary @order-event.json
```

For entry events, the Worker acts only when `state` is `closed`, `reduce_only` is `false`, `filled_size` is positive, and `client_order_id` starts with `1m14_` or `15m14_`. It places an initial stop as a new `POST /api/delta-prod/orders` order using the filled size, opposite side, and calculated stop trigger. The stop order uses a 10-point limit-price offset, `reduce_only: true`, and an `sl_<entry-order-id>` client ID. Its client ID is durably claimed before the POST; event replays cannot submit another stop. An uncertain stop submission is left for reconciliation, not retried. The `1m/14` stop uses the candle low/high, with risk kept between 0.05% and 0.10% of entry; the `15m/14` stop uses the candle low/high, with at least 0.05% distance from entry. If the entry candle cannot be loaded, both strategies fall back to a stop exactly 0.05% adverse from the average fill price. A filled stop order is matched by its recorded exchange order ID and marks the protective stop closed. Stop/entry IDs and trailing state are saved in `exchange_protective_stops`; the raw WebSocket event is not stored.

Trailing updates use `PUT /api/delta-prod/orders` with `{id, product_id, limit_price, stop_price, size}`. The stop order ID and production product ID are included in the body. `stop_price` is the trigger; `limit_price` is 10 points below it for a sell stop and 10 points above it for a buy stop. The Worker updates only when the stop tightens, at most once per second per position. If the desired stop has already been crossed, it attempts to rebase 0.02% beyond the latest BTCUSD price only if this tightens the active stop. This is a fallback, not an immediate market exit. The `15m/14` strategy moves to breakeven at +0.50%, then trails 0.50% behind best price after +0.90%. The `1m/14` strategy locks +0.05% from entry at +0.15% best favorable movement to account for the specified 0.05% charge, activates candle trailing at +0.40%, and uses each completed 1-minute candle's low/high. At +1.00%, its stop locks +0.85% from entry and continues trailing without loosening.

The live market feed and candle tracking run independently of simulated trading, so protective-stop trailing continues without a paper engine. No paper positions are simulated. Existing paper SQLite tables are retained but unused.

## Market data and administration

The candle page shows the latest 1,440 completed one-minute BTCUSD candles and refreshes once per minute. Its liquidity-swings section analyzes the last 24 hours of candles with selectable 1-, 3-, 5-, or 15-minute intervals and 5, 7, or 14 pivot points. The defaults are 15 minutes and 14 pivot points. The swing logic is attributed to LuxAlgo and licensed for noncommercial use under CC BY-NC-SA 4.0.

The protected database browser shows order attempts and supports pagination. Other eligible records can be deleted, but order-attempt rows are intentionally retained as the durable duplicate-prevention ledger. Protective-stop state is persisted in the Durable Object's SQLite database. Sign in at `/login` using the `ADMIN_TOKEN` secret; the HttpOnly session lasts one hour. For local development, create `.dev.vars` with `ADMIN_TOKEN=your-password`; for Cloudflare, run `npx wrangler secret put ADMIN_TOKEN`.

See [TRADING_STRATEGY.md](./TRADING_STRATEGY.md) for the initial-stop and trailing rules.

## Deploy

```bash
npm run deploy
```
