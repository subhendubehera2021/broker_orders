# BTCUSD liquidity-swings API

A Vercel API fetches the latest 24 hours of BTCUSD candles from Delta Exchange and returns the latest unbroken liquidity swing levels for the `1m/14` and `15m/14` setups. It does not place orders.

## Run locally

```sh
npm test
```

Run the API locally with the Vercel CLI:

```sh
npx vercel dev
```

Open the interactive Swagger UI at `http://localhost:3000/docs/`. Use **Authorize** to enter the `CRON_SECRET` bearer token, then try the documented endpoints.

Set `CRON_SECRET` in Vercel project settings. For local development, create `.env.local` with a long random secret. Requests must include it as a bearer token:

```sh
curl "http://localhost:3000/api/liquidity-swings" \
  -H "Authorization: Bearer <CRON_SECRET>"
```

Check the last successful calculation with:

```sh
curl "http://localhost:3000/api/last-execution" \
  -H "Authorization: Bearer <CRON_SECRET>"
```

## Deploy and schedule

Import this branch into Vercel and deploy it. Add `CRON_SECRET` as an environment variable for the deployment. In cron-job.org, create a GET job for:

```text
https://<your-vercel-domain>/api/liquidity-swings
```

Set the job interval to one minute and add the request header `Authorization: Bearer <same CRON_SECRET>`. Each request calculates both the `1m/14` and `15m/14` setups.

The endpoint responds with the latest unbroken swing high and low for each setup under `setups.1m14` and `setups.15m14`; it does not include candle data. Each level includes its swing metadata, and may be `tracking` or `qualified`. If no unbroken swing exists for a side, that level is `null`. A swing needs 14 candles on each side to confirm. Successful responses include `lastSuccessfulExecution`; the protected `GET /api/last-execution` endpoint returns that timestamp separately.

The deployed Swagger UI is available at `https://<your-vercel-domain>/docs/`, and its OpenAPI document is at `/openapi.json`.

The timestamp is held only in server memory and is not durable. Vercel can restart or create separate function instances, so `/api/last-execution` may return `null` or a timestamp from a different warm instance. Use a shared persistent store if the timestamp must reliably survive restarts or be visible across instances. Order placement is not implemented. cron-job.org triggers the request but does not store the response as application data.

## Attribution and license

The liquidity-swing indicator is an adaptation of Liquidity Swings [LuxAlgo], licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The adaptation is noncommercial and shared under the same license.
