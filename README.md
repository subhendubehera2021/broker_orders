# BTCUSD LTP on Cloudflare

A Cloudflare Worker and Durable Object that receives BTCUSD ticker updates from Delta Exchange, caches the latest LTP, broadcasts updates to browser clients over Server-Sent Events (SSE), and displays it in a plain HTML UI.

## Local development

```bash
npm install
npm run dev
```

Open the local URL shown by Wrangler. The live LTP UI is at `/`, the candle table is at `/candles`, the paper-trading dashboard is at `/paper`, the database login is at `/login`, and the protected SQLite browser is at `/database`. Candle JSON is at `/api/candles`, paper-trading state is at `/api/paper/state`, live price JSON is at `/api/ltp`, and the SSE stream is at `/events`.

The database browser shows all application tables with pagination and supports deleting individual rows. Sign in at `/login` using the `ADMIN_TOKEN` secret; the HttpOnly session lasts one hour. For local development, create `.dev.vars` with `ADMIN_TOKEN=your-password`; for Cloudflare, run `npx wrangler secret put ADMIN_TOKEN` and enter your password when prompted. The secret is not stored in the repository or browser storage. Deleting positions, orders, or runtime rows can affect the paper engine.

The protected `POST /api/exchange/orders` endpoint forwards a validated BTCUSD demo order to `trade.brinto.in/api/delta-demo/orders`, using the `DELTA_DEMO_API_KEY` Worker secret as the proxy's `x-api-key`. Configure it locally in the ignored `.dev.vars` file or run `npx wrangler secret put DELTA_DEMO_API_KEY` for Cloudflare. It currently accepts product 84 (`BTCUSD`), up to 118 contracts, limit orders with `stop_loss_order`, `last_traded_price`, and `gtc`; send the order fields as JSON. Each valid placement attempt is recorded in the protected database browser's **Demo order attempts** table (`exchange_order_attempts`): submitted payload, status (`submitting`, `success`, `error`, or `unknown`), gateway HTTP status/response, and error detail. The API key is never stored. The response includes an `x-order-attempt-id` header; if the request outcome cannot be confirmed, check that row before retrying. This endpoint only places orders: it does not cancel them, connect submissions to new strategy levels, or record exchange orders in the paper-trading tables. A successful gateway response means the request was accepted by the gateway, not necessarily filled.

The candle page shows the latest 1,440 completed one-minute BTCUSD candles and refreshes once per minute. Its liquidity-swings section analyzes the last 24 hours of candles with selectable 1-, 3-, 5-, or 15-minute intervals and 5, 7, or 14 pivot points. The defaults are 15 minutes and 14 pivot points. The swing logic is attributed to LuxAlgo and licensed for noncommercial use under CC BY-NC-SA 4.0.

The paper engine runs in the SQLite-backed Durable Object and is disabled by default. Use the toggle on the main page (admin login required) to enable or stop it. While off, no Delta feed or periodic alarm runs, and state/SSE requests do not start the engine. Turning it off flushes current snapshots, closes the feed, and pauses strategy processing; persisted open simulated positions remain open and are managed again if the engine is re-enabled. When on, the `/paper` page loads its full state on open and when you click **Refresh data**; BTCUSD LTP, pending entries, and open positions update live over SSE, while trade/event history refreshes on state changes or manually. A Durable Object alarm checks every 30 seconds. The 15m/14 setup refreshes levels every 15 minutes; the 1m/14 setup refreshes every minute. Both simulate entries at crossed swing levels. The 15m/14 setup uses the trigger candle's low (long) or high (short) as its initial stop, moves to entry at +0.50% favorable movement, and starts a 0.50% trail at +0.90%. New 1m/14 positions use a fixed initial stop 0.25% from entry; at +0.40%, candle trailing activates and after each completed 1-minute candle the long stop may rise to its low and the short stop may fall to its high, never loosening. Already-open 1m/14 positions keep their existing stops and trailing rules. For each setup, only the latest unbroken high and low remain pending; older pending entries are canceled, while already-open positions continue to be managed. On upgrade, pending 1m/7 entries are canceled; any open 1m/7 positions continue with their existing stop behavior and historical remarks. There is no fixed target; the full position stays open until its stop is hit. Each level is used once. Each signal uses 0.118 BTC (118 contracts) at 200x leverage, and both setups can hold positions concurrently. Orders, positions, and trades include a remark such as `long_15_14`, `short_15_14`, `long_1_14`, or `short_1_14` (side, interval minutes, pivot lookback). Orders, positions, closed trades, and engine events persist in SQLite. Live LTP and mark price stay in memory instead of being written for every update; candle snapshots are flushed at most every 30 seconds and changed position stop/best-price snapshots at most every 60 seconds. Entries, exits, and their events are saved immediately. If the Durable Object restarts, recent in-memory candle changes and up to 60 seconds of trailing-stop/best-price changes may be lost. This is paper trading only: no exchange orders are submitted, and displayed gross P&L excludes fees, funding, and slippage.

See [TRADING_STRATEGY.md](./TRADING_STRATEGY.md) for the complete entry, stop, and position-management rules.

## Deploy

```bash
npm run deploy
```
