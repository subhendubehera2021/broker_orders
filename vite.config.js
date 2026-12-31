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

  const SYMBOL_MASTER_URLS = [
    'https://public.fyers.in/sym_details/NSE_CM.csv',
    'https://public.fyers.in/sym_details/MCX_COM.csv',
    'https://public.fyers.in/sym_details/NSE_FO.csv',
    'https://public.fyers.in/sym_details/BSE_CM.csv',
  ];
  let symbolCache = null;
  let symbolLoadPromise = null;

  function classifySymbol(symbol, exchange) {
    if (symbol.endsWith('-INDEX')) return 'Indices';
    if (symbol.endsWith('FUT')) return 'Futures';
    if (symbol.endsWith('CE') || symbol.endsWith('PE')) return 'Options';
    if (exchange === 'MCX') return 'Commodities';
    return 'Stocks';
  }

  async function loadFyersSymbols() {
    if (symbolCache) return symbolCache;
    if (symbolLoadPromise) return symbolLoadPromise;

    symbolLoadPromise = (async () => {
      const seen = new Set();
      const all = [];
      await Promise.all(
        SYMBOL_MASTER_URLS.map(async (url) => {
          try {
            const res = await fetch(url);
            if (!res.ok) return;
            const text = await res.text();
            const lines = text.split('\n');
            for (const line of lines) {
              if (!line) continue;
              const cols = line.split(',');
              const symbol = (cols[9] || '').trim();
              if (!symbol || seen.has(symbol)) continue;
              seen.add(symbol);
              const exchange = symbol.split(':')[0] || '';
              const description = (cols[1] || symbol).trim();
              const shortName = (cols[13] || symbol.split(':')[1] || symbol).trim();
              all.push({
                symbol,
                shortName,
                description,
                exchange,
                category: classifySymbol(symbol, exchange),
              });
            }
          } catch {
            // ignore individual CSV fetch failure
          }
        }),
      );
      symbolCache = all;
      return all;
    })();

    return symbolLoadPromise;
  }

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

          server.middlewares.use('/fyers-search', async (req, res) => {
            const url = new URL(req.url || '/', 'http://localhost');
            const q = (url.searchParams.get('q') || '').trim().toUpperCase();
            const category = (url.searchParams.get('category') || 'All').trim();
            const all = await loadFyersSymbols();

            if (category === 'Options') {
              const underlyings = new Map();
              for (const item of all) {
                if (item.category !== 'Options') continue;
                const root = item.shortName.toUpperCase();
                if (q && !root.includes(q) && !item.description.toUpperCase().includes(q)) continue;
                if (underlyings.has(root)) continue;

                let chainSymbol = '';
                if (root === 'NIFTY') chainSymbol = 'NSE:NIFTY50-INDEX';
                else if (root === 'BANKNIFTY') chainSymbol = 'NSE:NIFTYBANK-INDEX';
                else if (root === 'FINNIFTY') chainSymbol = 'NSE:FINNIFTY-INDEX';
                else if (root === 'MIDCPNIFTY') chainSymbol = 'NSE:MIDCPNIFTY-INDEX';
                else if (root === 'SENSEX') chainSymbol = 'BSE:SENSEX-INDEX';
                else if (root === 'BANKEX') chainSymbol = 'BSE:BANKEX-INDEX';
                else {
                  const match = all.find(
                    (x) =>
                      x.shortName.toUpperCase() === root &&
                      (x.category === 'Futures' || x.category === 'Stocks' || x.category === 'Indices'),
                  );
                  chainSymbol = match ? match.symbol : item.symbol;
                }

                underlyings.set(root, {
                  symbol: chainSymbol,
                  shortName: root,
                  description: `${root} Options`,
                  exchange: item.exchange,
                  category: 'Options',
                });
                if (underlyings.size >= 40) break;
              }

              const items = Array.from(underlyings.values());
              if (q) {
                items.sort((a, b) => {
                  const aStart = a.shortName.startsWith(q) ? 0 : 1;
                  const bStart = b.shortName.startsWith(q) ? 0 : 1;
                  return aStart - bStart || a.shortName.length - b.shortName.length;
                });
              }
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ items }));
              return;
            }

            const filtered = [];
            for (const item of all) {
              if (category !== 'All' && item.category !== category) continue;
              if (q) {
                const symUp = item.symbol.toUpperCase();
                const descUp = item.description.toUpperCase();
                const shortUp = item.shortName.toUpperCase();
                if (!symUp.includes(q) && !descUp.includes(q) && !shortUp.includes(q)) continue;
              }
              filtered.push(item);
              if (filtered.length >= 250) break;
            }

            if (q) {
              filtered.sort((a, b) => {
                const aExact = a.shortName.toUpperCase().startsWith(q) ? 0 : 1;
                const bExact = b.shortName.toUpperCase().startsWith(q) ? 0 : 1;
                if (aExact !== bExact) return aExact - bExact;
                return a.symbol.length - b.symbol.length;
              });
            }

            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ items: filtered.slice(0, 60) }));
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
