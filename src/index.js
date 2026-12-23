import 'dotenv/config';
import { startOrderPositionStream } from './order-position-stream.js';
import { createStopLossHandler } from './stop-loss.js';

let stopStream;

function readSessionFromEnv() {
  const session = {
    token: process.env.NEO_TOKEN?.trim(),
    sid: process.env.NEO_SID?.trim(),
    baseUrl: process.env.NEO_BASE_URL?.trim(),
  };
  const missing = Object.entries(session)
    .filter(([, value]) => !value)
    .map(([name]) => ({ token: 'NEO_TOKEN', sid: 'NEO_SID', baseUrl: 'NEO_BASE_URL' })[name]);

  if (missing.length) {
    throw new Error(`Missing required environment variable(s): ${missing.join(', ')}`);
  }
  return session;
}

function main() {
  const session = readSessionFromEnv();
  const handleFilledOrder = createStopLossHandler({
    apiKey: process.env.SL_API_KEY,
    onStatus: (message) => console.log(`[stop-loss] ${message}`),
  });
  console.log('Starting order/position stream with stop-loss placement enabled.');
  stopStream = startOrderPositionStream(session, {
    onEvent: ({ kind, data }) => {
      console.log(JSON.stringify({ type: kind, data }));
      if (kind === 'order') {
        void handleFilledOrder(data).catch(() => {
          console.error('[stop-loss] Unexpected handler error; inspect broker order book before retrying.');
        });
      }
    },
    onStatus: (message) => console.log(`[status] ${message}`),
  });
}

function shutdown() {
  stopStream?.();
  process.exit(0);
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

try {
  main();
} catch (error) {
  console.error(`Startup failed: ${error.message}`);
  process.exitCode = 1;
}
