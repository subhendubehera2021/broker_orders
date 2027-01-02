import { defineConfig, loadEnv } from 'vite';
import { fyersDataSocket } from 'fyers-api-v3';
import WebSocket from 'ws';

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

  const neoToken = (env.NEO_TOKEN || env.VITE_NEO_TOKEN || '').trim();
  const neoSid = (env.NEO_SID || env.VITE_NEO_SID || '').trim();
  const neoMarketToken = (env.NEO_MARKET_TOKEN || env.VITE_NEO_MARKET_TOKEN || '').trim();
  const neoBaseUrl = (env.NEO_BASE_URL || env.VITE_NEO_BASE_URL || 'https://cis.kotaksecurities.com')
    .trim()
    .replace(/\/+$/, '');
  const kotakOrderApiKey = (env.KOTAK_ORDER_API_KEY || 'SKB9178').trim();
  let activeLockPasscode = (env.LOCK_PASSCODE || env.VITE_LOCK_PASSCODE || '766254').trim();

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
              const lotSize = Math.max(1, parseInt(cols[3], 10) || 1);
              const exchToken = (cols[12] || '').trim();
              const segPrefixMap = {
                1010: 'nse_cm',
                1011: 'nse_fo',
                1210: 'bse_cm',
                1211: 'bse_fo',
                1120: 'mcx_fo',
              };
              const segName =
                segPrefixMap[String(cols[0] || '').slice(0, 4)] ||
                (exchange === 'MCX' ? 'mcx_fo' : '');
              const neosymbol = segName && exchToken ? `${segName}|${exchToken}` : '';
              all.push({
                symbol,
                shortName,
                description,
                exchange,
                lotSize,
                neosymbol,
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
        activeSocket = null;
        broadcastEvent('fyers_error', {
          message: typeof err === 'string' ? err : err?.message || 'FYERS WebSocket error',
        });
      });

      skt.on('close', () => {
        isConnected = false;
        activeSocket = null;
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

  let neoSocket = null;
  let neoCredsKey = '';
  let neoConnected = false;
  const neoClients = new Set();

  function broadcastNeo(event, payload) {
    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of neoClients) {
      res.write(frame);
    }
  }

  function ensureKotakOrderSocket(token, sid, baseUrl, targetRes) {
    const key = `${baseUrl}|${sid}|${token}`;
    if (neoSocket && neoCredsKey === key) {
      sendSse(targetRes, 'status', {
        status: neoConnected ? 'connected' : 'connecting',
        message: neoConnected ? 'Kotak Order WS connected' : 'Connecting Kotak Order WS...',
      });
      return;
    }

    if (neoSocket) {
      try {
        neoSocket.close(1000, 'Reconnect');
      } catch {
        // ignore
      }
      neoSocket = null;
    }

    neoCredsKey = key;
    neoConnected = false;

    let wsUrl;
    try {
      const u = new URL(baseUrl);
      u.protocol = u.protocol === 'http:' ? 'ws:' : 'wss:';
      u.pathname = '/realtime';
      u.search = '';
      u.hash = '';
      wsUrl = u.toString();
    } catch (err) {
      sendSse(targetRes, 'kotak_error', { message: err?.message || 'Invalid Kotak Base URL' });
      return;
    }

    const skt = new WebSocket(wsUrl);
    neoSocket = skt;

    skt.on('open', () => {
      skt.send(`{type:cn,Authorization:${token},Sid:${sid},src:WEB}`);
      broadcastNeo('status', { status: 'connecting', message: 'Kotak WS handshake sent...' });
    });

    skt.on('message', (raw) => {
      const text = raw.toString();
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        broadcastNeo('activity', { kind: 'raw', text });
        return;
      }
      if (msg?.type === 'cn' || msg?.ak === 'ok') {
        neoConnected = true;
        broadcastNeo('status', { status: 'connected', message: 'Kotak Order WS connected' });
        broadcastNeo('activity', { kind: 'connection', data: msg });
      } else if (msg?.type === 'order') {
        broadcastNeo('order', msg.data || msg);
      } else if (msg?.type === 'position') {
        broadcastNeo('position', msg.data || msg);
      } else {
        broadcastNeo('activity', { kind: msg?.type || 'other', data: msg });
      }
    });

    skt.on('error', () => {
      neoConnected = false;
      broadcastNeo('kotak_error', { message: 'Kotak Order WebSocket error (check token/SID)' });
    });

    skt.on('close', (code) => {
      neoConnected = false;
      broadcastNeo('status', { status: 'disconnected', message: `Kotak WS closed (${code})` });
    });
  }

  return {
    plugins: [
      {
        name: 'fyers-env-and-stream',
        configureServer(server) {
          server.middlewares.use('/api/auth/validate-passcode', (req, res) => {
            if (req.method !== 'POST') {
              res.statusCode = 405;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ valid: false, error: 'Method not allowed' }));
              return;
            }
            let raw = '';
            req.on('data', (chunk) => {
              raw += chunk;
            });
            req.on('end', () => {
              res.setHeader('Content-Type', 'application/json');
              try {
                const body = JSON.parse(raw || '{}');
                const passcode = String(body.passcode ?? body.pin ?? '').trim();
                if (passcode && passcode === activeLockPasscode) {
                  res.statusCode = 200;
                  res.end(JSON.stringify({ valid: true }));
                } else {
                  res.statusCode = 401;
                  res.end(JSON.stringify({ valid: false, error: 'The PIN is incorrect. Try again.' }));
                }
              } catch {
                res.statusCode = 400;
                res.end(JSON.stringify({ valid: false, error: 'Invalid request body' }));
              }
            });
          });

          server.middlewares.use('/api/auth/change-passcode', (req, res) => {
            if (req.method !== 'POST') {
              res.statusCode = 405;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
              return;
            }
            let raw = '';
            req.on('data', (chunk) => {
              raw += chunk;
            });
            req.on('end', () => {
              res.setHeader('Content-Type', 'application/json');
              try {
                const body = JSON.parse(raw || '{}');
                const currentPasscode = String(body.currentPasscode || '').trim();
                const newPasscode = String(body.newPasscode || '').trim();
                if (currentPasscode !== activeLockPasscode) {
                  res.statusCode = 401;
                  res.end(JSON.stringify({ ok: false, error: 'Current PIN is incorrect. Try again.' }));
                  return;
                }
                if (!/^\d{6}$/.test(newPasscode)) {
                  res.statusCode = 400;
                  res.end(JSON.stringify({ ok: false, error: 'New PIN must be 6 digits.' }));
                  return;
                }
                activeLockPasscode = newPasscode;
                res.statusCode = 200;
                res.end(JSON.stringify({ ok: true }));
              } catch {
                res.statusCode = 400;
                res.end(JSON.stringify({ ok: false, error: 'Invalid request body' }));
              }
            });
          });

          server.middlewares.use('/kotak-order-config', (_req, res) => {
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                configured: Boolean(neoToken && neoSid),
                token: neoToken,
                sid: neoSid,
                marketToken: neoMarketToken,
                baseUrl: neoBaseUrl,
              }),
            );
          });

          server.middlewares.use('/kotak-order-stream', (req, res) => {
            const url = new URL(req.url || '/', 'http://localhost');
            const token = (url.searchParams.get('token') || neoToken).trim();
            const sid = (url.searchParams.get('sid') || neoSid).trim();
            const baseUrl = (url.searchParams.get('baseUrl') || neoBaseUrl).trim().replace(/\/+$/, '');

            res.writeHead(200, {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
              Connection: 'keep-alive',
            });
            res.write(':ok\n\n');

            if (!token || !sid) {
              sendSse(res, 'kotak_error', {
                message: 'Set NEO_TOKEN & NEO_SID in .env or connect in Kotak Neo modal',
              });
              res.end();
              return;
            }

            neoClients.add(res);
            ensureKotakOrderSocket(token, sid, baseUrl, res);

            req.on('close', () => {
              neoClients.delete(res);
            });
          });

          server.middlewares.use('/fyers-config', (_req, res) => {
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                configured: Boolean(envAuth),
                auth: envAuth,
                symbol: envSymbol,
                baseUrl: envBaseUrl,
              }),
            );
          });

          server.middlewares.use('/fyers-symbol-info', async (req, res) => {
            const url = new URL(req.url || '/', 'http://localhost');
            const symbol = (url.searchParams.get('symbol') || '').trim().toUpperCase();
            const all = await loadFyersSymbols();
            const found = all.find((item) => item.symbol.toUpperCase() === symbol);
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                symbol,
                lotSize: found?.lotSize || 1,
                neosymbol: found?.neosymbol || '',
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

            const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
            const filtered = [];
            for (const item of all) {
              if (category !== 'All' && item.category !== category) continue;
              if (tokens.length > 0) {
                const haystack = `${item.symbol} ${item.description} ${item.shortName}`.toUpperCase();
                if (!tokens.every((tok) => haystack.includes(tok))) continue;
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
        '/brinto-api': {
          target: 'https://trade.brinto.in',
          changeOrigin: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/brinto-api/, ''),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              proxyReq.setHeader('x-api-key', kotakOrderApiKey);
              proxyReq.setHeader('accept', 'application/json');
            });
          },
        },
        '/kotak-trade': {
          target: neoBaseUrl,
          changeOrigin: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/kotak-trade/, ''),
          router: (req) => {
            const custom = req.headers['x-kotak-base-url'];
            if (typeof custom === 'string' && /^https?:\/\//i.test(custom)) {
              return custom;
            }
            return neoBaseUrl;
          },
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq, req) => {
              if (!req.headers.authorization && neoMarketToken) {
                proxyReq.setHeader('Authorization', neoMarketToken);
              }
              if (!req.headers.auth && neoToken) {
                proxyReq.setHeader('Auth', neoToken);
              }
              if (!req.headers.sid && neoSid) {
                proxyReq.setHeader('Sid', neoSid);
              }
              proxyReq.setHeader('neo-fin-key', 'neotradeapi');
            });
          },
        },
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
