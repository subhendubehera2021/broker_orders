# BTCUSD LTP on Cloudflare

A Cloudflare Worker and Durable Object that receives BTCUSD ticker updates from Delta Exchange, caches the latest LTP, broadcasts updates to browser clients over Server-Sent Events (SSE), and displays it in a plain HTML UI.

## Local development

```bash
npm install
npm run dev
```

Open the local URL shown by Wrangler. The live LTP UI is at `/`, the candle table is at `/candles`, candle JSON is at `/api/candles`, live price JSON is at `/api/ltp`, and the SSE stream is at `/events`.

The candle page shows the latest 1,440 completed one-minute BTCUSD candles and refreshes once per minute. Its liquidity-swings section analyzes the last 24 hours of candles with selectable 1-, 3-, 5-, or 15-minute intervals and 5, 7, or 14 pivot points. The defaults are 15 minutes and 14 pivot points. The swing logic is attributed to LuxAlgo and licensed for noncommercial use under CC BY-NC-SA 4.0.

## Deploy

```bash
npm run deploy
```
