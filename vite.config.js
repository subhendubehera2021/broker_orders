import { defineConfig, loadEnv } from 'vite';
import { fyersDataSocket } from 'fyers-api-v3';

function buildFyersAuth(appId, token) {
  const cleanToken = (token || '').trim();
  const cleanAppId = (appId || '').trim();
  if (!cleanToken) return '';
  if (cleanToken.includes(':')) return cleanToken;
  return cleanAppId ? `${cleanAppId}:${cleanToken}` : cleanToken;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const envAppId = (env.FYERS_APP_ID || env.VITE_FYERS_APP_ID || '').trim();
  const envToken = (env.FYERS_TOKEN || env.VITE_FYERS_TOKEN || '').trim();
  const envAuth = buildFyersAuth(envAppId, envToken);
  const envBaseUrl = (env.FYERS_BASE_URL || env.VITE_FYERS_BASE_URL || 'https://api-t1.fyers.in')
    .trim()
    .replace(/\/+$/, '');
  const envSymbol = (env.FYERS_SYMBOL || env.VITE_FYERS_SYMBOL || 'MCX:CRUDEOIL27JANFUT').trim();

  let activeSocket = null;
  let activeAuth = '';
  let activeSymbol = '';
  let isConnected = false;
  let lastTick = null;
  const clients = new Set();

  function sendSse(res, event, payload) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  }

  function broadcastEvent(event, payload) {
    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of clients) {
      res.write(frame);
    }
  }

  function ensureFyersSocket(auth, symbol, targetRes) {
    if (!auth || !symbol) return;

    if (activeSocket && activeAuth === auth) {
      if (activeSymbol !== symbol) {
        try {
          if (activeSymbol) activeSocket.unsubscribe([activeSymbol]);
          activeSymbol = symbol;
          lastTick = null;
          activeSocket.subscribe([symbol]);
        } catch (err) {
          sendSse(targetRes, 'fyers_error', {
            message: err?.message || 'Failed to subscribe to symbol',
          });
        }
      }
      if (isConnected) {
        sendSse(targetRes, 'status', {
          status: 'connected',
          message: `FYERS WS live · ${activeSymbol}`,
        });
        if (lastTick) {
          sendSse(targetRes, 'tick', lastTick);
        }
      }
      return;
    }

    if (activeSocket) {
      try {
        activeSocket.close();
      } catch {
        // ignore close errors
      }
      activeSocket = null;
    }

    activeAuth = auth;
    activeSymbol = symbol;
    isConnected = false;
    lastTick = null;

    try {
      const skt = fyersDataSocket.getInstance(auth, '/tmp', false);
      activeSocket = skt;

      skt.on('connect', () => {
        isConnected = true;
        broadcastEvent('status', { status: 'connected', message: `FYERS WS live · ${activeSymbol}` });
        skt.subscribe([activeSymbol]);
      });

      skt.on('message', (msg) => {
        const items = Array.isArray(msg) ? msg : [msg];
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const ltp = Number(item.ltp);
          if (!Number.isFinite(ltp)) continue;
          if (item.symbol && activeSymbol && item.symbol !== activeSymbol) continue;

          const tick = {
            ltp,
            open: Number(item.open_price) || ltp,
            high: Number(item.high_price) || ltp,
            low: Number(item.low_price) || ltp,
            close: ltp,
            volume: Number(item.vol_traded_today) || 0,
            timestampSec: Number(item.last_traded_time) || Math.floor(Date.now() / 1000),
          };
          lastTick = tick;
          broadcastEvent('tick', tick);
        }
      });

      skt.on('error', (err) => {
        isConnected = false;
        broadcastEvent('fyers_error', {
          message: typeof err === 'string' ? err : err?.message || 'FYERS WebSocket error',
        });
      });

      skt.on('close', () => {
        isConnected = false;
        broadcastEvent('status', { status: 'disconnected', message: 'FYERS WebSocket closed' });
      });

      skt.connect();
    } catch (err) {
      isConnected = false;
      sendSse(targetRes, 'fyers_error', {
        message: err?.message || 'Failed to initialize FYERS WebSocket',
      });
    }
  }

  return {
    plugins: [
      {
        name: 'fyers-env-and-stream',
        configureServer(server) {
          server.middlewares.use('/fyers-config', (_req, res) => {
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                configured: Boolean(envAuth),
                symbol: envSymbol,
                baseUrl: envBaseUrl,
              }),
            );
          });

          server.middlewares.use('/fyers-stream', (req, res) => {
            const url = new URL(req.url || '/', 'http://localhost');
            const symbol = (url.searchParams.get('symbol') || envSymbol).trim();
            const auth = (url.searchParams.get('auth') || envAuth).trim();

            res.writeHead(200, {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
              Connection: 'keep-alive',
            });

            if (!auth) {
              res.write(
                `event: fyers_error\ndata: ${JSON.stringify({ message: 'Missing FYERS_TOKEN in .env' })}\n\n`,
              );
              res.end();
              return;
            }

            res.write(':ok\n\n');
            clients.add(res);
            ensureFyersSocket(auth, symbol, res);

            req.on('close', () => {
              clients.delete(res);
            });
          });
        },
      },
    ],
    server: {
      proxy: {
        '/fyers-api': {
          target: envBaseUrl,
          changeOrigin: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/fyers-api/, ''),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq, req) => {
              if (!req.headers.authorization && envAuth) {
                proxyReq.setHeader('Authorization', envAuth);
              }
            });
          },
        },
      },
    },
  };
});
