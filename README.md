# BTCUSD LTP on Cloudflare

A Cloudflare Worker and Durable Object that receives BTCUSD ticker updates from Delta Exchange, caches the latest LTP, broadcasts updates to browser clients over Server-Sent Events (SSE), and displays it in a plain HTML UI.

## Local development

```bash
npm install
npm run dev
```

Open the local URL shown by Wrangler. The live LTP UI is at `/`, the candle table is at `/candles`, candle JSON is at `/api/candles`, live price JSON is at `/api/ltp`, and the SSE stream is at `/events`.

The candle page shows the latest 1,440 completed one-minute BTCUSD candles and refreshes once per minute.

## Deploy

```bash
npm run deploy
```
