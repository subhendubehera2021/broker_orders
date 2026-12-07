# BTCUSD liquidity-swings API

A single Vercel API function fetches the latest 24 hours of BTCUSD candles from Delta Exchange and returns the candles with their liquidity swing levels. It does not place orders or persist data.

## Run locally

```sh
npm test
```

Run the API locally with the Vercel CLI:

```sh
npx vercel dev
```

Set `CRON_SECRET` in Vercel project settings. For local development, create `.env.local` with a long random secret. Requests must include it as a bearer token:

```sh
curl "http://localhost:3000/api/liquidity-swings?resolution=1m&pivot=14" \
  -H "Authorization: Bearer <CRON_SECRET>"
```

## Deploy and schedule

Import this branch into Vercel and deploy it. Add `CRON_SECRET` as an environment variable for the deployment. In cron-job.org, create a GET job for:

```text
https://<your-vercel-domain>/api/liquidity-swings?resolution=1m&pivot=14
```

Set the job interval to one minute and add the request header `Authorization: Bearer <same CRON_SECRET>`. Use the 15-minute setup instead with `resolution=15m`; supported resolutions are `1m`, `3m`, `5m`, and `15m`, and supported pivot lookbacks are `5`, `7`, and `14`. The default is `15m` and `14`.

The endpoint responds with `symbol`, `resolution`, `pivotLookback`, the 24-hour time range, `candleCount`, and calculated `highs`/`lows`; it does not include candle data. A swing needs the selected number of candles on both sides to confirm. Its status is `tracking`, `qualified`, or `broken`.

The API is stateless: each cron request recalculates and returns the latest result. cron-job.org triggers the request but does not store the response as application data.

## Attribution and license

The liquidity-swing indicator is an adaptation of Liquidity Swings [LuxAlgo], licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The adaptation is noncommercial and shared under the same license.
