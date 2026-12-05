# BTCUSD LTP on Cloudflare

A Cloudflare Worker and Durable Object that receives BTCUSD ticker updates from Delta Exchange, caches the latest LTP, broadcasts updates to browser clients over Server-Sent Events (SSE), and displays it in a plain HTML UI.

## Local development

```bash
npm install
npm run dev
```

Open the local URL shown by Wrangler. The UI is available at `/`, live JSON at `/api/ltp`, and the SSE stream at `/events`.

## Deploy

```bash
npm run deploy
```
