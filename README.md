# BTCUSD LTP on Cloudflare

A Cloudflare Worker and Durable Object that receives BTCUSD ticker updates from Delta Exchange, caches the latest LTP, broadcasts updates to browser clients over Server-Sent Events (SSE), and displays it in a plain HTML UI.

## Local development

```bash
npm install
npm run dev
```

Open the local URL shown by Wrangler. The live LTP UI is at `/`, the candle table is at `/candles`, the paper-trading dashboard is at `/paper`, the database login is at `/login`, and the protected SQLite browser is at `/database`. Candle JSON is at `/api/candles`, paper-trading state is at `/api/paper/state`, live price JSON is at `/api/ltp`, and the SSE stream is at `/events`.

The database browser shows all application tables with pagination and supports deleting individual rows. Sign in at `/login` using the `ADMIN_TOKEN` secret; the HttpOnly session lasts one hour. For local development, create `.dev.vars` with `ADMIN_TOKEN=your-password`; for Cloudflare, run `npx wrangler secret put ADMIN_TOKEN` and enter your password when prompted. The secret is not stored in the repository or browser storage. Deleting positions, orders, or runtime rows can affect the paper engine.

The candle page shows the latest 1,440 completed one-minute BTCUSD candles and refreshes once per minute. Its liquidity-swings section analyzes the last 24 hours of candles with selectable 1-, 3-, 5-, or 15-minute intervals and 5, 7, or 14 pivot points. The defaults are 15 minutes and 14 pivot points. The swing logic is attributed to LuxAlgo and licensed for noncommercial use under CC BY-NC-SA 4.0.

The paper engine is server-side in the SQLite-backed Durable Object. Opening `/paper` starts the BTCUSD feed and engine. The page loads its full state on open and when you click **Refresh data**; BTCUSD LTP, pending entries, and open positions update live over SSE, while trade/event history refreshes on state changes or manually. This avoids polling the state API while keeping positions and unrealized P&L current. A Durable Object alarm checks every 30 seconds. The 15m/14 setup refreshes levels every 15 minutes; the 1m/14 setup refreshes every minute. Both simulate entries at crossed swing levels using the trigger candle's low (long) or high (short) as the initial stop. The 15m/14 setup moves to entry at +0.50% favorable movement and starts a 0.50% trail at +0.90%. New 1m/14 positions activate candle trailing at +0.40%; after each completed 1-minute candle, the long stop may rise to that candle's low and the short stop may fall to its high, never loosening. 1m/14 positions already open when this change is deployed keep their previous +0.20%-triggered, 0.20%-distance trail until they close. For each setup, only the latest unbroken high and low remain pending; older pending entries are canceled, while already-open positions continue to be managed. On upgrade, pending 1m/7 entries are canceled; any open 1m/7 positions continue with their existing stop behavior and historical remarks. There is no fixed target; the full position stays open until its stop is hit. Each level is used once. Each signal uses 0.118 BTC (118 contracts) at 200x leverage, and both setups can hold positions concurrently. Orders, positions, and trades include a remark such as `long_15_14`, `short_15_14`, `long_1_14`, or `short_1_14` (side, interval minutes, pivot lookback). Orders, positions, closed trades, and engine events persist in SQLite. Live LTP and mark price stay in memory instead of being written for every update; candle snapshots are flushed at most every 30 seconds and changed position stop/best-price snapshots at most every 60 seconds. Entries, exits, and their events are saved immediately. If the Durable Object restarts, recent in-memory candle changes and up to 60 seconds of trailing-stop/best-price changes may be lost. This is paper trading only: no exchange orders are submitted, and displayed gross P&L excludes fees, funding, and slippage.

See [TRADING_STRATEGY.md](./TRADING_STRATEGY.md) for the complete entry, stop, and position-management rules.

## Deploy

```bash
npm run deploy
```
