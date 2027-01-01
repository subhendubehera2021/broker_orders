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
  const params = new URLSearchParams();
  if (token.trim()) params.set('token', token.trim());
  if (sid.trim()) params.set('sid', sid.trim());
  if (baseUrl.trim()) params.set('baseUrl', baseUrl.trim());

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
