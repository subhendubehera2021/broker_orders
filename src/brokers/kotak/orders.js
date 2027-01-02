function buildKotakHeaders({ token, sid, baseUrl, marketToken }) {
  const headers = {
    'X-Kotak-Base-Url': (baseUrl || 'https://cis.kotaksecurities.com').trim(),
    accept: 'application/json',
  };
  if (marketToken && marketToken.trim()) headers.Authorization = marketToken.trim();
  if (token && token.trim()) headers.Auth = token.trim();
  if (sid && sid.trim()) headers.Sid = sid.trim();
  return headers;
}

async function parseKotakJson(res) {
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Kotak API returned non-JSON (${res.status}): ${text.slice(0, 120)}`);
  }
  if (!res.ok) {
    throw new Error(json?.error || json?.emsg || json?.message || `Kotak HTTP ${res.status}`);
  }
  return json;
}

export async function fetchKotakPositions(creds) {
  const res = await fetch('/kotak-trade/quick/user/positions', {
    method: 'GET',
    headers: {
      ...buildKotakHeaders(creds),
      accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
  });
  const json = await parseKotakJson(res);
  if (json?.stat === 'Not_Ok') {
    if (/no\s*(data|position|record)/i.test(String(json?.emsg || ''))) {
      return [];
    }
    throw new Error(json?.emsg || 'Kotak Positions API error');
  }
  return Array.isArray(json?.data) ? json.data : [];
}

export async function fetchKotakOrders(creds) {
  const res = await fetch('/kotak-trade/quick/user/orders', {
    method: 'GET',
    headers: buildKotakHeaders(creds),
  });
  const json = await parseKotakJson(res);
  if (json?.stat === 'Not_Ok') {
    if (/no\s*(data|order|record)/i.test(String(json?.emsg || ''))) {
      return [];
    }
    throw new Error(json?.emsg || 'Kotak Orders API error');
  }
  return Array.isArray(json?.data) ? json.data : [];
}

const KOTAK_INTERVAL_MAP = {
  '1m': { interval: '1min', days: 10 },
  '3m': { interval: '3min', days: 15 },
  '5m': { interval: '5min', days: 20 },
  '10m': { interval: '10min', days: 30 },
  '15m': { interval: '15min', days: 30 },
  '30m': { interval: '30min', days: 45 },
  '1H': { interval: '60min', days: 60 },
  '1D': { interval: 'D', days: 180 },
  '1W': { interval: 'W', days: 180 },
};

function formatIstDate(date) {
  const ist = new Date(date.getTime() + 19800 * 1000);
  return ist.toISOString().slice(0, 10);
}

export async function fetchKotakHistory({
  token = '',
  baseUrl = 'https://cis.kotaksecurities.com',
  neosymbol,
  timeframe = '1m',
}) {
  const cfg = KOTAK_INTERVAL_MAP[timeframe] || KOTAK_INTERVAL_MAP['1m'];
  const now = new Date();
  const from = new Date(now.getTime() - cfg.days * 86400 * 1000);

  const params = new URLSearchParams({
    neosymbol,
    fromdate: formatIstDate(from),
    todate: formatIstDate(now),
    interval: cfg.interval,
  });

  const headers = {
    'Content-Type': 'application/json',
    'X-Kotak-Base-Url': (baseUrl || 'https://cis.kotaksecurities.com').trim(),
  };
  if (token && token.trim()) {
    headers.Authorization = token.trim();
  }

  const res = await fetch(`/kotak-trade/market-data/1.0/historical/details?${params.toString()}`, {
    method: 'GET',
    headers,
  });
  const json = await parseKotakJson(res);
  if (json?.status === 'ERROR') {
    throw new Error(json?.fault?.message || 'Kotak Historical API error');
  }

  const rows = Array.isArray(json?.data?.candles) ? json.data.candles : [];
  const byTime = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const rawTs = String(row[0] || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    const ms = Date.parse(rawTs);
    if (!Number.isFinite(ms)) continue;
    const t = Math.floor(ms / 1000);
    const o = Number(row[1]);
    const h = Number(row[2]);
    const l = Number(row[3]);
    const c = Number(row[4]);
    const v = Number(row[5]) || 0;
    if (Number.isFinite(o) && Number.isFinite(h) && Number.isFinite(l) && Number.isFinite(c)) {
      byTime.set(t, { time: t, open: o, high: h, low: l, close: c, volume: v });
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

const kotakExpiriesCache = new Map();

export async function fetchKotakExpiries({
  token = '',
  baseUrl = 'https://cis.kotaksecurities.com',
  exchange = 'nse_fo',
  underlying = 'NIFTY',
  instrumentType = 'option',
}) {
  const key = `${exchange}|${String(underlying).toUpperCase()}|${instrumentType}`;
  if (kotakExpiriesCache.has(key)) {
    return kotakExpiriesCache.get(key);
  }

  const params = new URLSearchParams({
    underlying: String(underlying).toUpperCase(),
    exchange,
    instrument_type: instrumentType,
  });

  const headers = {
    'Content-Type': 'application/json',
    'X-Kotak-Base-Url': (baseUrl || 'https://cis.kotaksecurities.com').trim(),
  };
  if (token && token.trim()) {
    headers.Authorization = token.trim();
  }

  const res = await fetch(`/kotak-trade/market-data/1.0/watchlist/expiries?${params.toString()}`, {
    method: 'GET',
    headers,
  });
  const json = await parseKotakJson(res);
  if (json?.stat === 'Not_Ok' || json?.status === 'ERROR') {
    throw new Error(json?.emsg || json?.fault?.message || 'Kotak Expiries API error');
  }

  const list = Array.isArray(json?.expiries)
    ? json.expiries
    : Array.isArray(json?.data?.expiries)
      ? json.data.expiries
      : [];
  if (list.length > 0) {
    kotakExpiriesCache.set(key, list);
  }
  return list;
}

export async function fetchKotakOptionChain({
  token = '',
  baseUrl = 'https://cis.kotaksecurities.com',
  exchange = 'nse_fo',
  underlying = 'NIFTY',
  expiry = '',
  count = 40,
}) {
  const params = new URLSearchParams({
    exchange,
    underlying: String(underlying).toUpperCase(),
    count: String(count),
  });
  if (expiry) {
    params.set('expiry', expiry);
  }

  const headers = {
    'Content-Type': 'application/json',
    'X-Kotak-Base-Url': (baseUrl || 'https://cis.kotaksecurities.com').trim(),
  };
  if (token && token.trim()) {
    headers.Authorization = token.trim();
  }

  const [res, expiriesList] = await Promise.all([
    fetch(`/kotak-trade/market-data/1.0/watchlist/option-chain?${params.toString()}`, {
      method: 'GET',
      headers,
    }),
    fetchKotakExpiries({ token, baseUrl, exchange, underlying, instrumentType: 'option' }).catch(
      () => [],
    ),
  ]);
  const json = await parseKotakJson(res);
  if (json?.stat === 'Not_Ok' || json?.status === 'ERROR') {
    throw new Error(json?.emsg || json?.fault?.message || 'Kotak Option Chain API error');
  }

  const data = json?.data || json || {};
  const common = data.common_data || {};
  const calls = Array.isArray(data.call) ? data.call : [];
  const puts = Array.isArray(data.put) ? data.put : [];

  const exPrefix = exchange.startsWith('bse') ? 'BSE' : exchange.startsWith('mcx') ? 'MCX' : 'NSE';
  const strikeMap = new Map();
  let atmStrike = Number(data.spot?.ltp) || null;

  const ensureStrike = (s) => {
    if (!strikeMap.has(s)) {
      strikeMap.set(s, { strike: s, ce: null, pe: null });
    }
    return strikeMap.get(s);
  };

  for (const item of calls) {
    const inst = item?.inst || item?.instrument || {};
    const q = item?.quote || {};
    const oi = item?.oi || item?.openInterest || {};
    const strike = Number(inst.strkPrc ?? inst.strikePrice);
    if (!Number.isFinite(strike)) continue;
    if (String(inst.moneyness || '').toUpperCase() === 'ATM' && atmStrike === null) {
      atmStrike = strike;
    }
    const sym = inst.symbol ? `${exPrefix}:${inst.symbol}` : '';
    ensureStrike(strike).ce = {
      symbol: sym,
      neoSymbol: inst.neoSymbol || '',
      ltp: Number(q.ltp) || 0,
      volume: Number(q.vol ?? q.volume) || 0,
      oi: Number(oi.cur ?? oi.current) || 0,
    };
  }

  for (const item of puts) {
    const inst = item?.inst || item?.instrument || {};
    const q = item?.quote || {};
    const oi = item?.oi || item?.openInterest || {};
    const strike = Number(inst.strkPrc ?? inst.strikePrice);
    if (!Number.isFinite(strike)) continue;
    if (String(inst.moneyness || '').toUpperCase() === 'ATM' && atmStrike === null) {
      atmStrike = strike;
    }
    const sym = inst.symbol ? `${exPrefix}:${inst.symbol}` : '';
    ensureStrike(strike).pe = {
      symbol: sym,
      neoSymbol: inst.neoSymbol || '',
      ltp: Number(q.ltp) || 0,
      volume: Number(q.vol ?? q.volume) || 0,
      oi: Number(oi.cur ?? oi.current) || 0,
    };
  }

  const strikes = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);
  const expIso = common.expiryDt || '';
  const allExpIsos =
    expiriesList.length > 0 ? expiriesList : expIso ? [expIso] : [];
  const expiryData = allExpIsos.map((iso) => {
    const [yyyy, mm, dd] = String(iso).split('-');
    return {
      date: dd && mm && yyyy ? `${dd}-${mm}-${yyyy}` : iso,
      expiry: iso,
    };
  });

  return {
    spotPrice: atmStrike,
    spotSymbol: common.unlSymbol || underlying,
    lotSize: Math.max(1, Number(common.mktLot) || 1),
    expiryData,
    strikes,
  };
}

export async function fetchBrintoKotakSession() {
  const path = '/api/bharati/kotak-neo/auth/session-details';
  const parseSessionRes = async (res) => {
    const text = await res.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = {};
    }
    if (res.status === 404 || /no active.*kotak.*session/i.test(String(json?.error || json?.message || ''))) {
      return {
        authenticated: false,
        error: json?.error || json?.message || 'No active Bharati Kotak Neo session found',
      };
    }
    if (!res.ok) {
      throw new Error(json?.error || json?.message || json?.emsg || `Kotak session HTTP ${res.status}`);
    }
    return json;
  };

  try {
    const res = await fetch(`https://trade.brinto.in${path}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        'x-api-key': 'SKB9178',
      },
    });
    return await parseSessionRes(res);
  } catch (err) {
    if (err instanceof TypeError) {
      const fallbackRes = await fetch(`/brinto-api${path}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { accept: 'application/json' },
      });
      return await parseSessionRes(fallbackRes);
    }
    throw err;
  }
}

export async function loginBrintoKotakWithTotp(totp) {
  const path = '/api/bharati/kotak-neo/auth/login';
  const body = JSON.stringify({ totp: String(totp || '').trim() });
  try {
    const res = await fetch(`https://trade.brinto.in${path}`, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        'x-api-key': 'SKB9178',
        'Content-Type': 'application/json',
      },
      body,
    });
    return parseKotakJson(res);
  } catch (err) {
    if (err instanceof TypeError) {
      const fallbackRes = await fetch(`/brinto-api${path}`, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body,
      });
      return parseKotakJson(fallbackRes);
    }
    throw err;
  }
}

export async function cancelKotakOrder({ orderNumber, amo = 'NO', tradingSymbol = '' }) {
  const res = await fetch('https://trade.brinto.in/api/bharati/kotak-neo/orders/cancel', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'x-api-key': 'SKB9178',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      orderNumber: String(orderNumber),
      amo: amo === 'YES' ? 'YES' : 'NO',
      tradingSymbol: String(tradingSymbol),
    }),
  });
  return parseKotakJson(res);
}

export function roundToTickSize(value, tickSize = 0.05) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '0';
  const rounded = Math.round(num / tickSize) * tickSize;
  return rounded.toFixed(2);
}

export async function placeKotakOrder(creds, order) {
  const normalized = { ...order };
  if (normalized.pr !== undefined && Number(normalized.pr) > 0) {
    normalized.pr = roundToTickSize(normalized.pr);
  }
  if (normalized.tp !== undefined && Number(normalized.tp) > 0) {
    normalized.tp = roundToTickSize(normalized.tp);
  }
  const body = new URLSearchParams({ jData: JSON.stringify(normalized) });
  const res = await fetch('/kotak-trade/quick/order/rule/ms/place', {
    method: 'POST',
    headers: {
      ...buildKotakHeaders(creds),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  return parseKotakJson(res);
}

export function startKotakOrderStream({
  token = '',
  sid = '',
  baseUrl = 'https://cis.kotaksecurities.com',
  onOrder,
  onPosition,
  onActivity,
  onStatus,
  onError,
}) {
  const cleanToken = token.trim();
  const cleanSid = sid.trim();
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');

  if (cleanToken && cleanSid) {
    let stopped = false;
    let ws = null;
    let reconnectTimer = null;
    let reconnectDelay = 2000;
    const seenOrderEvents = new Set();

    let wsUrl;
    try {
      const u = new URL(cleanBase);
      u.protocol = u.protocol === 'http:' ? 'ws:' : 'wss:';
      u.pathname = '/realtime';
      u.search = '';
      u.hash = '';
      wsUrl = u.toString();
    } catch (err) {
      onError?.(err?.message || 'Invalid Kotak Base URL');
      return () => {};
    }

    const connectWs = () => {
      if (stopped) return;
      onStatus?.('connecting', 'Connecting Kotak Order WS...');
      try {
        ws = new WebSocket(wsUrl);
      } catch (err) {
        onError?.(err?.message || 'Failed to open Kotak Order WS');
        return;
      }

      ws.onopen = () => {
        if (stopped) return;
        ws.send(`{type:cn,Authorization:${cleanToken},Sid:${cleanSid},src:WEB}`);
        onStatus?.('connecting', 'Kotak WS handshake sent...');
      };

      ws.onmessage = (ev) => {
        if (stopped) return;
        const text = typeof ev.data === 'string' ? ev.data : '';
        let msg;
        try {
          msg = JSON.parse(text);
        } catch {
          onActivity?.({ kind: 'raw', text });
          return;
        }
        if (msg?.type === 'cn' || msg?.ak === 'ok') {
          reconnectDelay = 2000;
          onStatus?.('connected', 'Kotak Order WS connected');
          onActivity?.({ kind: 'connection', data: msg });
        } else if (msg?.type === 'order') {
          const order = msg.data || msg;
          if (order?.nOrdNo && order?.updRecvTm) {
            const dedupKey = `${order.nOrdNo}_${order.updRecvTm}`;
            if (seenOrderEvents.has(dedupKey)) return;
            seenOrderEvents.add(dedupKey);
            if (seenOrderEvents.size > 500) {
              const first = seenOrderEvents.values().next().value;
              seenOrderEvents.delete(first);
            }
          }
          onOrder?.(order);
        } else if (msg?.type === 'position') {
          onPosition?.(msg.data || msg);
        } else {
          onActivity?.({ kind: msg?.type || 'other', data: msg });
        }
      };

      ws.onerror = () => {
        if (stopped) return;
        onError?.('Kotak Order WebSocket error (check token/SID)');
      };

      ws.onclose = (ev) => {
        if (stopped) return;
        onStatus?.('disconnected', `Kotak WS closed (${ev.code})`);
        clearTimeout(reconnectTimer);
        const delay = reconnectDelay;
        reconnectDelay = Math.min(reconnectDelay * 2, 30000);
        reconnectTimer = setTimeout(connectWs, delay);
      };
    };

    connectWs();

    return () => {
      stopped = true;
      clearTimeout(reconnectTimer);
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          ws.close(1000, 'Disconnect');
        } catch {
          // ignore
        }
        ws = null;
      }
    };
  }

  const params = new URLSearchParams();
  if (cleanToken) params.set('token', cleanToken);
  if (cleanSid) params.set('sid', cleanSid);
  if (cleanBase) params.set('baseUrl', cleanBase);

  const qs = params.toString();
  const es = new EventSource(qs ? `/kotak-order-stream?${qs}` : '/kotak-order-stream');

  es.addEventListener('status', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      onStatus?.(data.status, data.message);
    } catch {
      // ignore
    }
  });

  es.addEventListener('order', (ev) => {
    try {
      onOrder?.(JSON.parse(ev.data));
    } catch {
      // ignore
    }
  });

  es.addEventListener('position', (ev) => {
    try {
      onPosition?.(JSON.parse(ev.data));
    } catch {
      // ignore
    }
  });

  es.addEventListener('activity', (ev) => {
    try {
      onActivity?.(JSON.parse(ev.data));
    } catch {
      // ignore
    }
  });

  es.addEventListener('kotak_error', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      onError?.(data.message || 'Kotak Neo WebSocket error');
    } catch {
      onError?.('Kotak Neo WebSocket error');
    }
  });

  es.onerror = () => {
    onStatus?.('connecting', 'Reconnecting Kotak Order WS...');
  };

  return () => {
    es.close();
  };
}

export async function placeBrintoKotakOrder({
  tradingSymbol,
  transactionType,
  quantity,
  product = 'NRML',
  orderType = 'L',
  price = '0',
  triggerPrice = '0',
  validity = 'DAY',
  amo,
  tag,
}) {
  const payload = {
    tradingSymbol: String(tradingSymbol),
    transactionType: transactionType === 'S' ? 'S' : 'B',
    quantity: String(quantity),
    product,
    orderType,
    price: roundToTickSize(price),
    triggerPrice: roundToTickSize(triggerPrice),
    validity,
    tag: tag || `tv_${Date.now()}`,
  };
  if (amo === 'YES') {
    payload.amo = 'YES';
  }

  const res = await fetch('https://trade.brinto.in/api/bharati/kotak-neo/options/nifty/order', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'x-api-key': 'SKB9178',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  return parseKotakJson(res);
}

export async function modifyBrintoKotakOrder({
  orderNumber,
  exchangeSegment = 'nse_fo',
  tradingSymbol,
  transactionType = 'B',
  quantity,
  product = 'NRML',
  orderType = 'L',
  price = '0',
  validity = 'DAY',
  instrumentToken = '',
  filledQuantity = '0',
  disclosedQuantity = '0',
  marketProtection = '0',
  dateDays = 'NA',
  triggerPrice = '0',
  amo,
}) {
  const payload = {
    orderNumber: String(orderNumber),
    exchangeSegment: String(exchangeSegment),
    tradingSymbol: String(tradingSymbol),
    transactionType: transactionType === 'S' ? 'S' : 'B',
    quantity: String(quantity),
    product,
    orderType,
    price: roundToTickSize(price),
    validity,
    filledQuantity: String(filledQuantity),
    disclosedQuantity: String(disclosedQuantity),
    marketProtection: String(marketProtection),
    dateDays: String(dateDays),
    triggerPrice: roundToTickSize(triggerPrice),
  };
  if (instrumentToken) {
    payload.instrumentToken = String(instrumentToken);
  }
  if (amo === 'YES') {
    payload.amo = 'YES';
  }

  const res = await fetch('https://trade.brinto.in/api/bharati/kotak-neo/orders/modify', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'x-api-key': 'SKB9178',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  return parseKotakJson(res);
}
