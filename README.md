# Broker Orders API

A Node.js, TypeScript, and Fastify service with separate Kotak Neo, Fyers, Paytm
Money, Sahi, Delta Exchange Demo, and Delta Exchange production broker modules. Kotak Neo provides
authentication, NIFTY option market data, margin estimates, and validated live
NIFTY option orders.

## Requirements

- Node.js 22 or later
- A Kotak Neo Trade API consumer key
- TOTP enabled for the Kotak Neo account
- Optional: Sahi API key ID and secret to enable the Sahi REST module

## Run locally

```sh
npm install
cp .env.example .env
# Set KOTAK_NEO_CONSUMER_KEY in .env
npm run dev
```

The checked-in environment template is configured for Kotak Neo production.

The web frontend is protected by a passcode configured through
`WEB_ACCESS_PASSCODE` in `.env`. A successful unlock stays active in that
browser until midnight India time. API routes remain directly accessible and
are not protected by this frontend gate.

To run the compiled service under PM2, install PM2 globally and use:

```sh
npm install --global pm2
npm run start:pm2
```

Manage the process with `pm2 status`, `pm2 logs kotak-neo-api`, and
`pm2 restart kotak-neo-api`.

Add `KOTAK_NEO_ORDER_BOOK_PATH=quick/user/orders` to `.env` to enable the
Orders page and API.

## API documentation

Start the service and open [http://127.0.0.1:3000/docs](http://127.0.0.1:3000/docs)
for interactive Swagger UI. The generated OpenAPI document is available at
`/docs/json`. Its top-level OpenAPI configuration is maintained in
`src/openapi.ts`; route schemas remain alongside their handlers and are combined
into the generated document.

Cross-origin browser API requests are allowed from `https://tv.brinto.in` and
HTTP(S) loopback origins (`localhost`, `127.0.0.1`, and `::1`) on any port,
including preflight requests for the `x-api-key` header.

The Kotak Neo login screen is available at [http://127.0.0.1:3000/](http://127.0.0.1:3000/).
It pre-fills the mobile number and UCC from local server settings. The MPIN
stays server-side; only the current TOTP is submitted by the browser.

For Fyers OAuth, configure `FYERS_APP_ID`, `FYERS_SECRET_KEY`, and
`FYERS_REDIRECT_URI` in `.env`, then register that exact HTTPS redirect URI in
the Fyers developer console. Open `/fyers` to sign in. The authorization code
is exchanged on the server; the access token is shown in the browser that
completed login and can be copied there. It is held in memory and cleared when
that browser session is disconnected or the service restarts. Open `/fyers`
using the same public HTTPS host configured in the callback URL.

For a separate Fyers app/account dedicated to TV Historical Data, set
`FYERS_TV_HISTORICAL_APP_ID` and `FYERS_TV_HISTORICAL_SECRET_KEY`. Register
`https://trade.brinto.in/api/fyers/tv-historical/auth/callback` as the redirect
URL in that Fyers app, then set the exact same value in
`FYERS_TV_HISTORICAL_REDIRECT_URI`. This assumes the API is served at
`https://trade.brinto.in`; if the API uses a different public host, use that
host with the same callback path. Start login from `/fyers/tv-historical`.
Its token session is separate from `/fyers` and is in-memory, so it ends on
logout or service restart. The four login/callback/session/logout endpoints
are listed in Swagger under **Fyers TV Historical Data**. Its authenticated
`GET /api/fyers/tv-historical/auth/session` response includes `appId` and
`accessToken`.

For the separate PFyers login/session, set `PFYERS_APP_ID`,
`PFYERS_SECRET_KEY`, and `PFYERS_REDIRECT_URI`. Register
`https://trade.brinto.in/api/pfyers/auth/callback` in that Fyers app and set the
same redirect URI in the environment. Open `/pfyers` to log in. PFyers keeps a
separate in-memory browser session and its token exchange sends `appId` instead
of `appIdHash`; the existing Fyers and TV Historical Data exchanges continue
using `appIdHash`. Its login, callback, session, and logout endpoints are in
Swagger under **PFyers**.

To enable Sahi, configure `SAHI_KEY_ID` and `SAHI_SECRET` in `.env` from the
Sahi API dashboard. The service uses Sahi's REST API directly (no SDK). For a
TOTP key, submit the current six-digit code at login; regular keys omit it.
Sahi access tokens stay in server memory and expire daily at 06:00 IST. Order
write routes require this service's `x-api-key`; Sahi itself also requires a
registered static IP for order placement, modification, and cancellation.

To add the separate Bharati Kotak Neo account, set all five
`BHARATI_KOTAK_NEO_*` credentials in `.env` (consumer key, mobile number, UCC,
MPIN, and financial key). This enables the isolated login page at
`/bharati` and its own in-memory session. Bharati's login does not affect the
primary Kotak Neo account. Bharati cancel and modify APIs use
`KOTAK_NEO_CANCEL_ORDER_PATH` and `KOTAK_NEO_MODIFY_ORDER_PATH`. Other Bharati
order paths and the order source use the primary Kotak Neo settings by default
and can be overridden with the corresponding `BHARATI_KOTAK_NEO_*` settings.

## Endpoints

Kotak Neo API routes are grouped under `/api/kotak-neo/` in Swagger. Existing
Kotak routes under `/api/` remain available for compatibility and are marked
deprecated; both route prefixes use the same handlers and session. For
example, `/api/auth/login` is also available as
`/api/kotak-neo/auth/login`.

- `GET /health` — process health check.
- `POST /api/sahi/auth/login` — mint and store the Sahi daily access token.
  Supply `{ "totp": "123456" }` only for TOTP keys. Requires this app's
  `x-api-key`.
- `GET /api/sahi/auth/session` and `POST /api/sahi/auth/logout` — inspect or
  clear the local Sahi token; logout requires this app's `x-api-key`.
- `GET /api/sahi/profile`, `/api/sahi/funds`, `/api/sahi/positions`, and
  `/api/sahi/orders` — proxy Sahi account, funds, portfolio, and order-book
  calls. Require this app's `x-api-key`.
- `GET /api/sahi/marketdata/ltp?instrumentIds=12027` and
  `/api/sahi/marketdata/quotes?instrumentIds=12027` — proxy Sahi market-data
  calls; comma-separated instrument IDs are supported. Both require this app's
  `x-api-key`.
- `POST /api/sahi/orders` — place an order using the Sahi request fields.
  `price` and `trigger_price` are integer paise, and this live order endpoint
  requires this app's `x-api-key`.
- `PUT /api/sahi/orders/{orderId}` and
  `DELETE /api/sahi/orders/{orderId}` — modify or cancel an order. Both require
  this app's `x-api-key`.

Sahi endpoints can be called with `curl` (no Sahi SDK is used). Example login
and account read:

```sh
curl -X POST http://127.0.0.1:3000/api/sahi/auth/login \
  -H 'Content-Type: application/json' \
  -H 'x-api-key: YOUR_APP_API_KEY' \
  --data '{"totp":"123456"}'

curl http://127.0.0.1:3000/api/sahi/funds \
  -H 'x-api-key: YOUR_APP_API_KEY'
```

Omit `totp` for a regular key. Sahi order prices use integer paise; see the
[Sahi order API reference](https://docs.sahi.com/api/v1/reference/orders/) for
valid segment, symbol, product, and order-type combinations.
- `GET /margin` — standalone margin calculator UI; requires an active local
  Kotak Neo session to show the calculator form.
- `GET /scrip-master` — browse and search the full NSE F&O instrument list.
- `GET /option-chain` — NIFTY option-chain UI using local contract data, with
  optional live index streaming after Kotak Neo sign-in.
- `GET /auto-trade` — analyze historical Kotak Neo candles for NIFTY option
  liquidity swings; choose an instrument, interval, and date range.
- `GET /orders` — view the authenticated Kotak Neo order book, separated into
  all, open, and closed orders.
- `GET /order-stream` — view live order lifecycle and position updates.
- `GET /api/orders` — retrieve the authenticated Kotak Neo order-book response.
- `GET /api/positions` — retrieve current positions from Kotak Neo; the Live
  activity page loads this snapshot before applying streaming updates.
- `GET /api/orders/stream` — authenticated Server-Sent Events relay for Kotak's
  order and position updates. Broker WebSocket streams are currently disabled,
  so this endpoint does not receive live updates and automatic SELL monitoring
  is unavailable.
- `POST /api/orders/{orderNumber}/cancel` — cancel an order only if it is still
  open in the current order book.
- `POST /api/orders/{orderNumber}/modify` — forward the supplied order details
  to Kotak Neo without local order-book, Scrip Master, or trading-rule checks.
  Kotak Neo determines whether the modification is accepted or rejected.
- `POST /api/auth/login` — submit the current TOTP. The service uses the
  server-side mobile number, UCC, and MPIN to complete authentication.
- `GET /api/auth/session` — check whether this process has an authenticated
  session. Broker tokens are never returned.
- `GET /fyers` — start Fyers OAuth and display the resulting access token in the
  browser session that completed login.
- `GET /api/fyers/auth/login` — create a short-lived Fyers authorization URL
  and OAuth state.
- `GET /api/fyers/auth/callback` — validate the OAuth state and exchange the
  Fyers authorization code for an access token.
- `GET /api/fyers/auth/session` — return the access token to the browser
  session established by the Fyers callback.
- `POST /api/fyers/auth/logout` — clear that browser's in-memory Fyers token.
- `GET /api/market/nifty/stream` — stream live NIFTY 50 index prices from the
  Kotak Neo market-data feed, relayed as Server-Sent Events. Broker WebSocket
  streams are currently disabled, so live prices are unavailable.
- `GET /api/scrip-master` — retrieve Scrip Master file paths from Kotak Neo.
- `GET /api/scrip-master/nse-fo` — retrieve the NSE F&O Scrip Master CSV.
- `GET /api/options/nifty/expiries` — list NIFTY option expiries from the
  local NSE F&O CSV.
- `GET /api/options/nifty/chain?expiry=DDMMMYYYY` — get local contract details
  for a selected NIFTY expiry.
- `GET /api/options/high-volume` — return Kotak Neo's option-chain response
  with only its highest-volume call and put retained, based on LTP. Defaults to
  `underlying=NIFTY`, `minPrice=130`, and `maxPrice=180`; these can be overridden.
  `expiry` (ISO date) and `count` (strikes, a multiple of 10; defaults to 40)
  are optional. Requires `KOTAK_NEO_CONSUMER_KEY`; when signed in, uses the base
  URL returned by Kotak, otherwise it uses `KOTAK_NEO_API_BASE_URL`.
- `GET /api/auto-trade/liquidity-swings?instrument=NIFTY26N0925100PE&interval=1min&pivotLookback=5&fromdate=2026-11-01&todate=2026-11-09`
  — fetch historical OHLCV candles for the local NIFTY option contract and
  return detected swing levels. Pivot lookback accepts 3, 5, 10, 14, or 20
  candles and defaults to 5. Requires a Kotak Neo session. The endpoint enforces
  Kotak's interval-specific maximum date ranges.
- `POST /api/margin` — check the required margin for the supplied order details
  using the current authenticated session. This does not place an order.
- `POST /api/options/nifty/order` — submit a live NIFTY option order. Requires an
  authenticated Kotak Neo session and a contract in the local NSE F&O Scrip
  Master.
- `GET /api/bharati/kotak-neo/auth/session` and
  `POST /api/bharati/kotak-neo/auth/login` — check or establish Bharati's
  separate Kotak Neo session. The login API accepts the current TOTP; all other
  credentials remain server-side.
- `GET /api/bharati/kotak-neo/auth/session-details` — return Bharati's stored
  Kotak Neo session details, including the trade token. Requires the app's
  `x-api-key` header; treat the response as highly sensitive.
- `POST /api/bharati/kotak-neo/options/nifty/order` — submit a live order for
  Bharati. The API forwards the submitted `tradingSymbol` to Kotak
  Neo without checking it against the local Scrip Master; the caller must
  validate the contract. Requires Bharati's active session and this app's
  `x-api-key`. Bracket orders also require the contract's `instrumentToken`.
- `POST /api/bharati/kotak-neo/auth/logout` — clear Bharati's local session.
- `/bharati/orders` — Bharati's order-history UI. Sign in at `/bharati`, then
  enter the app API key to load/refresh the order book.
- `GET /api/bharati/kotak-neo/orders` — retrieve the authenticated Bharati
  Kotak Neo order book. Requires Bharati's active session and this app's
  `x-api-key` header. Configure `KOTAK_NEO_ORDER_BOOK_PATH` or the Bharati
  account override.
- `POST /api/bharati/kotak-neo/orders/cancel` — cancel one of Bharati's Kotak
  Neo orders. Requires `orderNumber`, Bharati's active session, and this app's
  `x-api-key`; AMO cancellation also requires `tradingSymbol`.
- `POST /api/bharati/kotak-neo/orders/modify` — submit an order modification
  with the original order details and changed values. Requires Bharati's active
  session and this app's `x-api-key`. Kotak Neo determines whether the order
  can be modified.
- `POST /api/auth/logout` — clear the in-memory session from this process. This
  does not revoke the session with Kotak Neo.
- `GET /api/paytm-money/auth/login` — get the Paytm Money login URL. The registered
  Paytm Money Return URL must be this app's public
  `/api/paytm-money/auth/callback` URL.
- `GET /api/paytm-money/auth/callback?success=true&requestToken=...&state=...`
  — complete Paytm Money login; `request_token` is also accepted. Tokens are
  stored server-side and not returned.
- `GET /api/paytm-money/user-details` — get account details using the stored
  Paytm Money read token; requires this app's `x-api-key` header.
- `GET /api/paytm-money/orders` — retrieve the authenticated user's Paytm Money
  orders for the day using the stored read token; requires this app's `x-api-key`
  header. The full broker order records, including `ext_info`, are returned.
- `POST /api/paytm-money/orders/regular` — submit a live Paytm Money regular
  order using the authenticated Paytm Money session; requires this app's
  `x-api-key` header. The API does not support `MKT` orders; use `LMT` for limit
  orders.
- `POST /api/paytm-money/orders/regular/modify` — modify a pending Paytm Money
  regular order; requires `order_no`, `serial_no`, `group_id`, and this app's
  `x-api-key` header.
- `POST /api/paytm-money/orders/regular/cancel` — cancel a pending Paytm Money
  regular order; requires `order_no`, `serial_no`, `group_id`, and this app's
  `x-api-key` header.
- `POST /api/paytm-money/auth/logout` — clear Paytm Money tokens stored in this
  process; requires this app's `x-api-key` header and does not revoke the
  broker-side session.
- `POST /api/delta-demo/orders` — place a buy or sell order in Delta Exchange
  Demo/testnet. Requires this app's `x-api-key` header and Delta Demo API
  credentials configured server-side.
- `POST /api/delta-prod/orders` — place a live Delta Exchange India order.
  Requires separate production credentials and can create real financial exposure.
- `PUT /api/delta-prod/orders` — modify a live production order by `id` and
  `product_id`.
- `DELETE /api/delta-prod/orders` — cancel a live production order by `id` or
  `client_order_id`, together with `product_id`.
- `POST /api/delta-demo/orders/btc-stop-market-entry` — place a BTCUSD Demo
  stop-market order using a client order ID, side, size, reduce-only flag, and
  trigger.
- `POST /api/delta-demo/orders/{orderId}/stop-loss` — place a reduce-only
  stop-limit order for an executed order.
- `PUT /api/delta-demo/orders/{orderId}/stop-loss` — modify a standalone
  reduce-only stop-loss by its Delta order ID.
- `POST /api/delta-demo/orders/bracket` — place a BUY/SELL stop-limit entry
  with attached stop-loss and take-profit limit brackets.
- `POST /api/delta-demo/positions/bracket` — attach paired stop-loss and
  take-profit exits to an existing Demo position.
- `PUT /api/delta-demo/orders/bracket` — update an existing order's attached
  bracket stop-loss and/or take-profit trigger and limit prices.
- `PUT /api/delta-demo/orders` — modify a Demo order by `id` and `product_id`.
- `DELETE /api/delta-demo/orders` — cancel a Demo order by `id` or
  `client_order_id`, together with `product_id`.

## Delta Exchange production orders

The separate `delta-exchange-prod` module is pinned to Delta Exchange India's
production host (`https://api.india.delta.exchange`) and never uses Demo
credentials. Configure `DELTA_PROD_API_KEY` and `DELTA_PROD_API_SECRET` to
enable it. These credentials can place live orders and must be kept server-side.
Requests also require this app's `x-api-key` header.

`POST /api/delta-prod/orders` accepts Delta's order fields. `product_id`, `size`,
`side` (`buy` or `sell`), and `order_type` (`limit_order` or `market_order`)
are required. Limit orders require `limit_price`; stop orders require
`stop_price`. Use the production product catalogue for valid IDs and trading
rules. This endpoint submits real orders:

```sh
curl http://127.0.0.1:3000/api/delta-prod/orders \
  -H 'Content-Type: application/json' \
  -H 'x-api-key: YOUR_APP_API_KEY' \
  --data '{
    "product_id": 27,
    "size": 1,
    "side": "buy",
    "order_type": "limit_order",
    "limit_price": "59000",
    "time_in_force": "gtc"
  }'
```

Order submission is not retried automatically and has no idempotency guarantee.
If the result is uncertain, check the production order book before retrying.
Modify an order by sending its Delta `id`, `product_id`, and at least one
supported field to change (`limit_price`, `size`, `mmp`, `post_only`,
`stop_price`, or `trail_amount`):

```json
{
  "id": 123456789,
  "product_id": 27,
  "limit_price": "59100",
  "size": 1
}
```

Cancel by sending the `product_id` and either the Delta order `id` or your
`client_order_id`:

```json
{
  "id": 123456789,
  "product_id": 27
}
```

Both operations use the production API and can affect live orders.

## Delta Exchange Demo orders

The Delta Exchange Demo module is pinned to Delta's India testnet host
(`https://cdn-ind.testnet.deltaex.org`); it cannot be redirected to production.
Configure a Demo-created API key and secret using `DELTA_DEMO_API_KEY` and
`DELTA_DEMO_API_SECRET`. The secret is used server-side to sign requests and is
never returned. Requests to this app also require the app's `x-api-key` header.

`POST /api/delta-demo/orders` accepts Delta's order fields. `product_id`, `size`,
`side` (`buy` or `sell`), and `order_type` (`limit_order` or `market_order`)
are required. Limit orders require `limit_price`. Prices and decimal amounts
are sent as strings to preserve precision. Optional fields include stop and
take-profit parameters, bracket prices, `time_in_force` (`gtc` or `ioc`),
`post_only`, `reduce_only`, and `client_order_id`. Use Delta's product API to
find current product IDs and trading rules before placing orders.

For a BTCUSD stop-market order, call
`POST /api/delta-demo/orders/btc-stop-market-entry`. The route uses Demo
`product_id` 84 and submits `order_type: "market_order"` with
`stop_order_type: "stop_loss_order"`. Set `reduce_only` to `false` for an
entry that can open/increase a position, or `true` to restrict the order to
reducing an existing position. For entries, `side` is the entry direction;
for reduce-only exits, it is the closing side (`sell` to reduce a long, `buy`
to reduce a short). Include the stop trigger as `stop_price`:

```sh
curl http://127.0.0.1:3000/api/delta-demo/orders/btc-stop-market-entry \
  -H 'Content-Type: application/json' \
  -H 'x-api-key: YOUR_APP_API_KEY' \
  --data '{
    "client_order_id": "btc-entry-demo-1",
    "side": "buy",
    "size": 1,
    "reduce_only": false,
    "stop_price": "45000"
  }'
```

For a reduce-only market stop that exits a long, use `"side": "sell"` and
`"reduce_only": true`.

Example Demo limit order:

```sh
curl http://127.0.0.1:3000/api/delta-demo/orders \
  -H 'Content-Type: application/json' \
  -H 'x-api-key: YOUR_APP_API_KEY' \
  --data '{"product_id":27,"size":1,"side":"buy","order_type":"limit_order","limit_price":"59000"}'
```

Order submission is not retried automatically and has no idempotency guarantee.
If the response is uncertain, check the Demo order book before submitting again.
For modification or cancellation, use the `id` returned in Delta's order
response and the matching `product_id`. A client order ID can also be used to
cancel an order.

To protect a filled order with a standalone SL, call
`POST /api/delta-demo/orders/{orderId}/stop-loss`. The service looks up the
source order to infer the product and closing side, checks that the requested
quantity has filled, then submits a reduce-only stop-limit order. Pass
`stop_price` as the trigger. If `limit_price` is omitted, the service adds a
10-price-point buffer: below the trigger for a SELL stop and above it for a
BUY stop. You can pass `limit_price` to override the automatic buffer.
`last_traded_price` is used as the trigger method. This is one request to this
app; it makes a signed order lookup followed by a signed order placement to
Delta. The older `stop_limit_price` field is still accepted as an alias for
`stop_price`.
Example for a filled BUY:

```sh
curl http://127.0.0.1:3000/api/delta-demo/orders/2181029800/stop-loss \
  -H 'Content-Type: application/json' \
  -H 'x-api-key: YOUR_APP_API_KEY' \
  --data '{"size":118,"stop_price":"44800"}'
```

For a filled SELL the service submits the stop order on the BUY side. A
stop-limit can remain unfilled if the market moves past its limit. The
10-point buffer is in the product's price units, not a number of ticks.

To modify that standalone SL, use the **SL order's ID** returned in the
placement response's `result.id` (not the original entry order ID). The service
verifies that it is a reduce-only stop-loss, then updates its trigger and limit
price. If `limit_price` is omitted, it applies the same 10-point directional
buffer; you may pass `limit_price` to override it. `size` is optional; omit it
to keep the current quantity. The older `stop_limit_price` field is still
accepted as an alias for `stop_price`.

```sh
curl -X PUT http://127.0.0.1:3000/api/delta-demo/orders/123456789/stop-loss \
  -H 'Content-Type: application/json' \
  -H 'x-api-key: YOUR_APP_API_KEY' \
  --data '{"size":1,"stop_price":"44000"}'
```

The bracket entry endpoint accepts a stop-limit entry plus both SL and TP
bracket prices. The entry's `stop_price`/`limit_price` are distinct from the
bracket exit fields `bracket_stop_loss_price`,
`bracket_stop_loss_limit_price`, `bracket_take_profit_price`, and
`bracket_take_profit_limit_price`. To update either bracket leg later, send
`PUT /api/delta-demo/orders/bracket` with the original entry `id`, `product_id`,
and a complete trigger/limit pair for the SL and/or TP leg. This uses Delta's
`PUT /v2/orders/bracket`; it does not change the entry order's own stop price.

Example stop-limit entry with stop-loss and take-profit brackets:

```json
{
  "product_id": 84,
  "product_symbol": "BTCUSD",
  "size": 1,
  "side": "buy",
  "order_type": "limit_order",
  "stop_order_type": "stop_loss_order",
  "stop_price": "45200",
  "limit_price": "45300",
  "bracket_stop_loss_price": "44000",
  "bracket_stop_loss_limit_price": "43900",
  "bracket_take_profit_price": "47000",
  "bracket_take_profit_limit_price": "46900",
  "bracket_stop_trigger_method": "mark_price"
}
```

Example update of both bracket legs:

```json
{
  "id": 123,
  "product_id": 84,
  "bracket_stop_loss_price": "44100",
  "bracket_stop_loss_limit_price": "44000",
  "bracket_take_profit_price": "47100",
  "bracket_take_profit_limit_price": "47000",
  "bracket_stop_trigger_method": "mark_price"
}
```

For an already-open position, `POST /api/delta-demo/positions/bracket` uses
Delta's dedicated `POST /v2/orders/bracket` endpoint. Delta defines this as a
paired SL/TP bracket that closes the full position, so do not provide a size:

```json
{
  "product_id": 84,
  "product_symbol": "BTCUSD",
  "stop_loss_order": {
    "order_type": "limit_order",
    "stop_price": "44000",
    "limit_price": "43900"
  },
  "take_profit_order": {
    "order_type": "limit_order",
    "stop_price": "47000",
    "limit_price": "46900"
  },
  "bracket_stop_trigger_method": "last_traded_price"
}
```

The values are examples, not trading advice; use the live Demo product details,
position, and price precision. A stop-limit exit can remain unfilled if the
market moves past its limit.

Example login request:

```json
{ "totp": "123456" }
```

The login response contains only `{ "authenticated": true }`. Session tokens
are held in process memory and are lost when the service restarts. This is a
single-process starter, not a multi-user session store. Logout only discards
the local tokens; use Kotak Neo's own session controls to revoke broker-side
access.

After TOTP/MPIN validation, the service uses Kotak's returned `data.baseUrl`
for authenticated post-login API requests (quotes, margin, and orders). The
returned URL must be HTTPS on a `kotaksecurities.com` host; when it is absent,
the configured `KOTAK_NEO_API_BASE_URL` remains the compatibility fallback.
If Kotak supplies `data.hsServerId`, the client includes it as the optional
`sId` query parameter; order submission does not depend on that field.

Retrieve Scrip Master paths through this service (the configured Neo API token
is attached server-side):

```sh
curl http://127.0.0.1:3000/api/scrip-master
```

Browse all NSE F&O instruments at
[http://127.0.0.1:3000/scrip-master](http://127.0.0.1:3000/scrip-master).
The page provides search across every field, pagination, and a CSV download.

Open the NIFTY option chain at
[http://127.0.0.1:3000/option-chain](http://127.0.0.1:3000/option-chain) without
signing in to browse contracts. Contract details and expiries are read from the
local [`src/nse_fo.csv`](./src/nse_fo.csv) file. Live NIFTY and option prices
from Kotak Neo's WebSocket feed are disabled. Replace the CSV with an updated
NSE F&O Scrip Master when you need new contracts. The page groups calls and
puts by strike and supports expiry selection.

The margin calculator has a separate UI route at
[http://127.0.0.1:3000/margin](http://127.0.0.1:3000/margin). Sign in at `/`
first; the calculator checks the active session before showing the form.
The equivalent API request accepts the order fields from Kotak Neo's `jData`
as JSON:

```sh
curl http://127.0.0.1:3000/api/margin \
  -H 'Content-Type: application/json' \
  --data '{"brkName":"KOTAK","brnchId":"ONLINE","exSeg":"nse_cm","prc":"12500","prcTp":"L","prod":"CNC","qty":"1","tok":"11536","trnsTp":"B"}'
```

The service sends this to Kotak Neo as a form-encoded `jData` field and adds
the current session token, session ID, and financial key server-side.

## Live NIFTY option orders

`POST /api/options/nifty/order` places a real order with Kotak Neo. The endpoint
only accepts a NIFTY option whose exact expiry and trading symbol are present in
the local `src/nse_fo.csv` Scrip Master. Quantity is in units and must be a
multiple of that contract's lot size. The order ticket supports BUY and SELL,
`L`, `MKT`, `SL`, and `SL-M` order types, and the `MIS`, `NRML`, `CO`, and
`BO` products. `CNC` and `MTF` are not valid for NIFTY F&O. Market and
stop-market orders send price `"0"`; stop orders and cover orders require a
trigger price. Bracket orders require square-off/stop-loss types and values,
plus trailing-stop settings. The server resolves the bracket order's scrip
token from the local Scrip Master rather than accepting one from the browser.
`DAY`/`IOC`, AMO, disclosed quantity, market protection, and an optional tag
are also configurable in the ticket.

Example limit-order request:

```sh
curl http://127.0.0.1:3000/api/options/nifty/order \
  -H 'Content-Type: application/json' \
  --data '{"expiry":"03NOV2026","tradingSymbol":"NIFTY03NOV2026CE","transactionType":"B","quantity":"75","product":"MIS","orderType":"L","price":"100","validity":"DAY"}'
```

Replace the example symbol and quantity with a contract and lot multiple from
the selected local expiry. For a bracket order (`"product":"BO"`), also supply
`squareOffType`, `squareOffValue`, `stopLossType`, `stopLossValue`,
`trailingStopLoss`, and `trailingSlValue`; the server adds Kotak's `tk` field
from the Scrip Master. The server supplies Kotak's exchange segment and order
defaults, and does not accept a broker token from the browser. Order submission
has no automatic retry or idempotency guarantee: if the API returns 502, 503,
or 504, the request may have reached Kotak despite the uncertain response.
Check the Kotak Neo order book before submitting it again. The option-chain BUY
buttons open a ticket prefilled with one lot; review and confirm the live order
before submission.

For app-submitted BUY orders using MIS or NRML, the server arms an automatic
SELL after Kotak's order stream reports the full fill. The SELL is an SL-limit
order for the filled quantity, with its limit and trigger set to ₹5 below the
average fill price (rounded to the nearest ₹0.05). The app shows armed,
submitted, or failed status in Live activity. CO and BO BUY orders are not
eligible. This automation runs on the authenticated server-side order stream,
not in the browser; it stays active while the service is running and logged in.
Pending auto-sells are held in memory and are lost if the service restarts or
you log out. Configure `KOTAK_NEO_ORDER_BOOK_PATH` to reconcile pending BUYs
after a stream reconnect. An SL-limit order may not fill if the market moves
past its limit price, so this is not a guaranteed exit or a guaranteed loss cap.

## Configuration

Copy `.env.example` to `.env` and set the values supplied for your Kotak Neo
application:

- `KOTAK_NEO_CONSUMER_KEY` — the API token generated in the Kotak Neo app or website.
- `KOTAK_NEO_MOBILE_NUMBER` and `KOTAK_NEO_UCC` — your account's registered
  mobile number and unique client code.
- `KOTAK_NEO_MPIN` — your account MPIN. The server uses it for login; it is
  never sent to or rendered in the browser.
- `KOTAK_NEO_FIN_KEY` — the Neo financial key for production.
- `KOTAK_NEO_API_BASE_URL` — the broker API base URL.
- `KOTAK_NEO_TOTP_LOGIN_PATH` and `KOTAK_NEO_TOTP_VALIDATE_PATH` — the
  environment-specific authentication paths.
- `KOTAK_NEO_SCRIP_MASTER_PATH` — the Scrip Master file-path endpoint.
- `KOTAK_NEO_MARGIN_PATH` — the check-margin endpoint.
- `KOTAK_NEO_ORDER_BOOK_PATH` — the order-book endpoint used by the Orders page.
- `KOTAK_NEO_CANCEL_ORDER_PATH` — the cancel-order endpoint used for open orders;
  set it to `quick/order/cancel` to enable cancellation.
- `KOTAK_NEO_MODIFY_ORDER_PATH` — the modify-order endpoint used for open NIFTY
  option orders; set it to `quick/order/vr/modify` to enable modification.
- `KOTAK_NEO_POSITIONS_PATH` — the current-positions endpoint used by Live
  activity; set it to `quick/user/positions`.
- `KOTAK_NEO_PLACE_ORDER_PATH` and `KOTAK_NEO_ORDER_SOURCE` — the live order
  endpoint and source identifier. These are optional for application startup
  but must both be set to enable live order placement.
- `KOTAK_NEO_LOG_LOGIN_RESPONSES` — set to `true` temporarily to log Kotak's
  TOTP login and validation response fields for diagnostics. Token, session,
  server ID, and other sensitive values are redacted; defaults to `false`.
- `KOTAK_NEO_QUOTES_PATH` — quote endpoint template; retain the
  `{neo_symbols}` and `{quote_type}` placeholders.
- `KOTAK_NEO_REQUEST_TIMEOUT_MS` — upstream request timeout in milliseconds.
- `PAYTM_MONEY_API_KEY` and `PAYTM_MONEY_API_SECRET_KEY` — optional Paytm Money
  developer credentials. Configure both to enable Paytm Money login and account
  details in Swagger; the secret remains server-side.
- `DELTA_DEMO_API_KEY` and `DELTA_DEMO_API_SECRET` — optional Delta Exchange
  Demo/testnet credentials. Configure both to enable Demo order placement; the
  API secret remains server-side.
- `DELTA_PROD_API_KEY` and `DELTA_PROD_API_SECRET` — optional Delta Exchange
  India production credentials. Configure both to enable live order placement;
  the API secret remains server-side.
- `OPEN_ORDER_PRICE_STEP` — rupee increment used by the Open orders Up/Down
  shortcuts; must be a positive multiple of ₹0.05 and defaults to `1`.
- `AUTO_SELL_STOP_LOSS_RUPEES` — rupee amount subtracted from the average fill
  price for an app-managed auto-sell stop-limit; defaults to `5`.
- `HOST` and `PORT` — service bind address and port.

The app composition lives in `src/app.ts`; broker-specific clients and routes
are kept in `src/kotak-neo/` and `src/paytm-money/`. The service reads all
runtime settings from the environment (loaded from `.env` for local
development) and does not embed Kotak endpoint or financial-key values in the
source.

Do not commit `.env` or send API credentials, TOTP codes, or MPINs to anyone.
Keep this service on a trusted network, use HTTPS if it is accessed remotely,
and follow Kotak Neo's account and API security requirements. The service does
not log request bodies or return broker tokens.

## Development

```sh
npm test
npm run build
npm start
```

The authentication routes and URL paths follow the
[official Kotak Neo Python SDK](https://github.com/Kotak-Neo/Kotak-neo-api-v2)
production TOTP login settings. Verify current requirements with Kotak Neo
before using a production account.
