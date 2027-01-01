function buildKotakHeaders({ token, sid, baseUrl }) {
  const headers = {
    'X-Kotak-Base-Url': (baseUrl || 'https://cis.kotaksecurities.com').trim(),
  };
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
    headers: buildKotakHeaders(creds),
  });
  const json = await parseKotakJson(res);
  return Array.isArray(json?.data) ? json.data : [];
}

export async function fetchKotakOrders(creds) {
  const res = await fetch('/kotak-trade/quick/user/orders', {
    method: 'GET',
    headers: buildKotakHeaders(creds),
  });
  const json = await parseKotakJson(res);
  return Array.isArray(json?.data) ? json.data : [];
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

export async function placeKotakOrder(creds, order) {
  const body = new URLSearchParams({ jData: JSON.stringify(order) });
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
          onStatus?.('connected', 'Kotak Order WS connected');
          onActivity?.({ kind: 'connection', data: msg });
        } else if (msg?.type === 'order') {
          onOrder?.(msg.data || msg);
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
        reconnectTimer = setTimeout(connectWs, 4000);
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
    price: String(price),
    triggerPrice: String(triggerPrice),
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
    price: String(price),
    validity,
    filledQuantity: String(filledQuantity),
    disclosedQuantity: String(disclosedQuantity),
    marketProtection: String(marketProtection),
    dateDays: String(dateDays),
    triggerPrice: String(triggerPrice),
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
