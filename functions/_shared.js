export function buildFyersAuth(appId, token) {
  const cleanToken = (token || '').trim();
  const cleanAppId = (appId || '').trim();
  if (!cleanToken) return '';
  if (cleanToken.includes(':')) return cleanToken;
  return cleanAppId ? `${cleanAppId}:${cleanToken}` : cleanToken;
}

export function readEnvConfig(env = {}) {
  const fyersAppId = (env.FYERS_APP_ID || env.VITE_FYERS_APP_ID || '').trim();
  const fyersToken = (env.FYERS_TOKEN || env.VITE_FYERS_TOKEN || '').trim();
  const fyersAuth = buildFyersAuth(fyersAppId, fyersToken);
  const fyersBaseUrl = (env.FYERS_BASE_URL || env.VITE_FYERS_BASE_URL || 'https://api-t1.fyers.in')
    .trim()
    .replace(/\/+$/, '');
  const fyersSymbol = (env.FYERS_SYMBOL || env.VITE_FYERS_SYMBOL || 'MCX:CRUDEOIL27JANFUT').trim();

  const neoToken = (env.NEO_TOKEN || env.VITE_NEO_TOKEN || '').trim();
  const neoSid = (env.NEO_SID || env.VITE_NEO_SID || '').trim();
  const neoMarketToken = (env.NEO_MARKET_TOKEN || env.VITE_NEO_MARKET_TOKEN || '').trim();
  const neoBaseUrl = (env.NEO_BASE_URL || env.VITE_NEO_BASE_URL || 'https://cis.kotaksecurities.com')
    .trim()
    .replace(/\/+$/, '');
  const kotakOrderApiKey = (env.KOTAK_ORDER_API_KEY || 'SKB9178').trim();

  return {
    fyersAuth,
    fyersBaseUrl,
    fyersSymbol,
    neoToken,
    neoSid,
    neoMarketToken,
    neoBaseUrl,
    kotakOrderApiKey,
  };
}

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

const SYMBOL_MASTER_URLS = [
  'https://public.fyers.in/sym_details/NSE_CM.csv',
  'https://public.fyers.in/sym_details/MCX_COM.csv',
  'https://public.fyers.in/sym_details/NSE_FO.csv',
  'https://public.fyers.in/sym_details/BSE_CM.csv',
];

let symbolCache = null;

function classifySymbol(symbol, exchange) {
  if (symbol.endsWith('-INDEX')) return 'Indices';
  if (symbol.endsWith('FUT')) return 'Futures';
  if (symbol.endsWith('CE') || symbol.endsWith('PE')) return 'Options';
  if (exchange === 'MCX') return 'Commodities';
  return 'Stocks';
}

export async function loadFyersSymbols() {
  if (symbolCache) return symbolCache;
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
}

const FORWARDED_REQ_HEADERS = [
  'accept',
  'content-type',
  'authorization',
  'auth',
  'sid',
  'neo-fin-key',
];

export async function proxyRequest(request, targetUrl, extraHeaders = {}) {
  try {
    const headers = new Headers();
    for (const name of FORWARDED_REQ_HEADERS) {
      const val = request.headers.get(name);
      if (val) headers.set(name, val);
    }
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v !== undefined && v !== null && v !== '') {
        headers.set(k, v);
      }
    }

    const init = {
      method: request.method,
      headers,
      redirect: 'follow',
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = await request.arrayBuffer();
    }

    const upstream = await fetch(targetUrl, init);
    const body = await upstream.arrayBuffer();
    const resHeaders = new Headers();
    const contentType = upstream.headers.get('content-type');
    if (contentType) resHeaders.set('Content-Type', contentType);
    resHeaders.set('Cache-Control', 'no-store');

    return new Response(body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: resHeaders,
    });
  } catch (err) {
    return jsonResponse(
      {
        error: err?.message || 'Upstream proxy request failed',
        targetUrl,
      },
      502,
    );
  }
}
