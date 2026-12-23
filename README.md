# Kotak Neo order and position WebSocket

A small Node.js client that uses an existing Kotak Neo trade session to stream live order and position updates. When a completed NIFTY option order is received, it submits a protective stop-loss order to the configured order API. It does not perform login/authentication or place, modify, or cancel the original trade orders.

## Requirements

- Node.js 20 or later
- A valid Kotak Neo trade-session token, SID, and base URL
- API key for the stop-loss order endpoint

## Setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env`.
3. Set `NEO_TOKEN`, `NEO_SID`, and `NEO_BASE_URL` in `.env` using your existing authenticated session details.
4. Set `SL_API_KEY` in `.env`; do not put the key in source code or commit it.
5. To run directly, use `npm start`. To run under PM2, use the commands below.

The client logs order and position event JSON to stdout. Press Ctrl+C to disconnect. Never commit `.env` or paste tokens into source code or logs. If the supplied trade session expires, replace its values in `.env` with a fresh session; this client does not renew sessions.

## Automatic stop-loss behavior

On a completed (`ordSt: complete`) NIFTY buy order, the client uses `avgPrc` as the fill price and submits one sell `SL` order with the filled quantity and product. The trigger is 8 points below the fill and the limit price is 10 points below the fill, rounded to the NIFTY option tick size of ₹0.05. Completed sell fills, existing SL orders, and non-NIFTY orders are ignored. Duplicate fill updates are suppressed for the life of the process; if the API response is rejected or times out, check the broker order book before retrying because the request may already have been accepted.

This client treats every completed NIFTY buy order as an entry requiring a stop-loss; it does not determine whether a buy order reduces or closes an existing position. Confirm that behavior matches your order flow before starting it with live credentials.

## Run with PM2

Install project dependencies once with `npm install`, then start the managed process with `npm run pm2:start`. In PowerShell, use `npm.cmd` instead (for example, `npm.cmd run pm2:start`). The ecosystem config runs one forked instance and restarts the process if it exits; the WebSocket client separately reconnects after socket disconnects.

Use `npm run pm2:status` to check status, `npm run pm2:logs` to follow logs, `npm run pm2:restart` to restart, `npm run pm2:stop` to stop, or `npm run pm2:delete` to remove it from PM2. The log command continues following output until interrupted. After changing `.env`, restart the process to load the updated session values.

PM2 keeps the process running under its daemon, but starting it automatically at Windows boot requires a separate Windows service or Task Scheduler setup.

## Tests

Run `npm test` to test stream message parsing without connecting to a broker account.

## API details

The WebSocket connection follows the official Kotak Neo [order/position streaming API reference](https://github.com/Kotak-Neo/Kotak-Neo/blob/main/docs/order-position-streaming-api.md). The WebSocket authentication frame is sent as the required raw string, not JSON. Automatic reconnect uses capped exponential backoff; session refresh requires a fresh session value in `.env`.
