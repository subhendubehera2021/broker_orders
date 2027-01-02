import { TIMEFRAME_SECONDS } from '../../chart/data.js';
import { startDirectFyersWs } from './ws.js';

function getActiveCrudeOilSymbol() {
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const now = new Date();
  // MCX Crude Oil front-month contract rolls mid-month; after the 19th use next month
  const target = now.getDate() > 19
    ? new Date(now.getFullYear(), now.getMonth() + 1, 1)
    : now;
  const yy = String(target.getFullYear()).slice(-2);
  const mmm = months[target.getMonth()];
  return `MCX:CRUDEOIL${yy}${mmm}FUT`;
}

export const FYERS_PRESETS = [
  { label: 'NIFTY 50', symbol: 'NSE:NIFTY50-INDEX' },
  { label: 'BANKNIFTY', symbol: 'NSE:NIFTYBANK-INDEX' },
  { label: 'CRUDEOIL', symbol: getActiveCrudeOilSymbol() },
  { label: 'RELIANCE', symbol: 'NSE:RELIANCE-EQ' },
  { label: 'TCS', symbol: 'NSE:TCS-EQ' },
  { label: 'SBIN', symbol: 'NSE:SBIN-EQ' },
];

const INITIAL_LOOKBACK_DAYS = 10;

const RESOLUTION_MAP = {
  '5s': { resolution: '5S', lookbackDays: 1 },
  '10s': { resolution: '10S', lookbackDays: 1 },
  '15s': { resolution: '15S', lookbackDays: 1 },
  '30s': { resolution: '30S', lookbackDays: 1 },
  '45s': { resolution: '45S', lookbackDays: 1 },
  '1m': { resolution: '1', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '2m': { resolution: '2', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '3m': { resolution: '3', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '5m': { resolution: '5', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '10m': { resolution: '10', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '15m': { resolution: '15', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '30m': { resolution: '30', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '45m': { resolution: '45', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '1H': { resolution: '60', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '2H': { resolution: '120', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '3H': { resolution: '180', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '4H': { resolution: '240', lookbackDays: INITIAL_LOOKBACK_DAYS },
  '1D': { resolution: 'D', lookbackDays: 90 },
  '1W': { resolution: 'W', lookbackDays: 365 },
  '1M': { resolution: 'M', lookbackDays: 730 },
};

export function buildFyersAuth(appId, token) {
  const cleanToken = (token || '').trim();
  const cleanAppId = (appId || '').trim();
  if (!cleanToken) return '';
  if (cleanToken.includes(':')) return cleanToken;
  return cleanAppId ? `${cleanAppId}:${cleanToken}` : cleanToken;
}

export const DEFAULT_FYERS_APP_ID = 'ALDOPB3HR2-100';
export const SECONDARY_FYERS_APP_ID = 'S7J7TDHVDD-100';

const BRINTO_FYERS_CONFIGS = {
  'ALDOPB3HR2-100': {
    appId: 'ALDOPB3HR2-100',
    secretKey: 'F710LMYMEO',
    redirectUri: 'https://trade.brinto.in/api/fyers/auth/callback',
    tokenRequestField: 'appIdHash',
  },
  'S7J7TDHVDD-100': {
    appId: 'S7J7TDHVDD-100',
    redirectUri: 'https://trade.brinto.in/api/fyers/auth/callback',
    tokenRequestField: 'appIdHash',
  },
};

export async function fetchBrintoFyersSession(appId = DEFAULT_FYERS_APP_ID) {
  const targetAppId = (appId || DEFAULT_FYERS_APP_ID).trim();
  const path = `/api/fyers/auth/session-details?appId=${encodeURIComponent(targetAppId)}`;
  const parseSessionResponse = async (res) => {
    const data = await res.json().catch(() => ({}));
    if (res.status === 404 || /no active fyers session/i.test(String(data?.error || data?.message || ''))) {
      return {
        authenticated: false,
        appId: targetAppId,
        error: data?.error || data?.message || 'No active Fyers session found',
      };
    }
    if (!res.ok) {
      throw new Error(data?.error || data?.message || `FYERS session HTTP ${res.status}`);
    }
    return data;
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
    return await parseSessionResponse(res);
  } catch (err) {
    if (err instanceof TypeError) {
      const fallbackRes = await fetch(`/brinto-api${path}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { accept: 'application/json' },
      });
      return await parseSessionResponse(fallbackRes);
    }
    throw err;
  }
}

export async function fetchBrintoFyersLogin(appId = DEFAULT_FYERS_APP_ID) {
  const targetAppId = (appId || DEFAULT_FYERS_APP_ID).trim();
  const payload = BRINTO_FYERS_CONFIGS[targetAppId] || {
    appId: targetAppId,
    redirectUri: 'https://trade.brinto.in/api/fyers/auth/callback',
    tokenRequestField: 'appIdHash',
  };
  const path = '/api/fyers/auth/login';
  const body = JSON.stringify(payload);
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
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || data?.message || `FYERS login HTTP ${res.status}`);
    return data;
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
      const data = await fallbackRes.json();
      if (!fallbackRes.ok) throw new Error(data?.error || data?.message || `FYERS login HTTP ${fallbackRes.status}`);
      return data;
    }
    throw err;
  }
}

let lastFyersLoginAt = 0;
let fyersLoginConfirmHandler = null;

export function setFyersLoginConfirmHandler(handler) {
  fyersLoginConfirmHandler = typeof handler === 'function' ? handler : null;
}

export async function openFyersLoginTab({ force = false, appId = DEFAULT_FYERS_APP_ID } = {}) {
  const now = Date.now();
  if (!force && now - lastFyersLoginAt < 5000) {
    return null;
  }
  lastFyersLoginAt = now;
  const targetAppId = (appId || DEFAULT_FYERS_APP_ID).trim();
  const data = await fetchBrintoFyersLogin(targetAppId);
  const loginUrl = data?.loginUrl;
  if (!loginUrl) {
    throw new Error('FYERS loginUrl missing in response');
  }
  if (fyersLoginConfirmHandler) {
    fyersLoginConfirmHandler(loginUrl, targetAppId);
  } else {
    window.open(loginUrl, '_blank', 'noopener,noreferrer');
  }
  return loginUrl;
}

function buildHeaders(auth) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth && auth.trim()) {
    headers.Authorization = auth.trim();
  }
  return headers;
}

async function parseJsonResponse(res) {
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`FYERS API returned non-JSON (${res.status}): ${text.slice(0, 140)}`);
  }
  if (!res.ok || json?.s === 'error') {
    const msg = json?.message || json?.errmsg || `FYERS HTTP ${res.status}`;
    const isAuthError = json?.code === -16 || /could not authenticate/i.test(msg);
    if (isAuthError) {
      void openFyersLoginTab().catch(() => { });
    }
    const err = new Error(msg);
    err.code = json?.code;
    err.isAuthError = isAuthError;
    throw err;
  }
  return json;
}

export async function fetchFyersProfile(auth) {
  const cleanAuth = (auth || '').trim();
  if (!cleanAuth) {
    throw new Error('FYERS access token not available. Connect FYERS first.');
  }
  const headers = {
    Authorization: cleanAuth,
    accept: 'application/json',
  };
  try {
    const res = await fetch('https://api-t1.fyers.in/api/v3/profile', {
      method: 'GET',
      cache: 'no-store',
      headers,
    });
    const json = await parseJsonResponse(res);
    return json?.data || {};
  } catch (err) {
    if (err instanceof TypeError) {
      const fallbackRes = await fetch('/fyers-api/api/v3/profile', {
        method: 'GET',
        cache: 'no-store',
        headers,
      });
      const json = await parseJsonResponse(fallbackRes);
      return json?.data || {};
    }
    throw err;
  }
}

export async function fetchFyersHistory({ auth, symbol, timeframe }) {
  const cfg = RESOLUTION_MAP[timeframe] || RESOLUTION_MAP['15m'];
  const rangeTo = Math.floor(Date.now() / 1000);
  const rangeFrom = rangeTo - cfg.lookbackDays * 86400;

  const params = new URLSearchParams({
    symbol: symbol.trim(),
    resolution: cfg.resolution,
    date_format: '0',
    range_from: String(rangeFrom),
    range_to: String(rangeTo),
    cont_flag: '1',
  });

  const res = await fetch(`/fyers-api/data/history?${params.toString()}`, {
    method: 'GET',
    headers: buildHeaders(auth),
  });

  const json = await parseJsonResponse(res);
  const rawCandles = Array.isArray(json?.candles) ? json.candles : [];

  const byTime = new Map();
  for (const [time, open, high, low, close, volume] of rawCandles) {
    const t = Number(time);
    const o = Number(open);
    const h = Number(high);
    const l = Number(low);
    const c = Number(close);
    const v = Number(volume) || 0;
    if (Number.isFinite(t) && Number.isFinite(o) && Number.isFinite(h) && Number.isFinite(l) && Number.isFinite(c)) {
      byTime.set(t, { time: t, open: o, high: h, low: l, close: c, volume: v });
    }
  }

  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

export function startFyersFeed({
  auth,
  symbol,
  timeframe,
  onHistory,
  onTick,
  onStatus,
  onError,
}) {
  let stopped = false;
  let stopDirectWs = null;
  let eventSource = null;
  let reconnectTimer = null;

  function openStream() {
    if (stopped) return;
    if (auth && auth.trim()) {
      stopDirectWs?.();
      stopDirectWs = startDirectFyersWs({
        auth: auth.trim(),
        symbol: symbol.trim(),
        onTick,
        onStatus,
        onError,
      });
      return;
    }

    if (eventSource) {
      try {
        eventSource.close();
      } catch {
        // ignore
      }
      eventSource = null;
    }

    const params = new URLSearchParams({ symbol: symbol.trim() });
    eventSource = new EventSource(`/fyers-stream?${params.toString()}`);

    eventSource.addEventListener('status', (ev) => {
      if (stopped) return;
      try {
        const data = JSON.parse(ev.data);
        onStatus?.(data.status, data.message);
        if (data.status === 'disconnected') {
          clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(openStream, 4000);
        }
      } catch {
        // ignore malformed status
      }
    });

    eventSource.addEventListener('tick', (ev) => {
      if (stopped) return;
      try {
        const tick = JSON.parse(ev.data);
        onTick?.(tick);
      } catch {
        // ignore malformed tick
      }
    });

    eventSource.addEventListener('fyers_error', (ev) => {
      if (stopped) return;
      try {
        const data = JSON.parse(ev.data);
        onError?.(data.message || 'FYERS stream error');
      } catch {
        onError?.('FYERS stream error');
      }
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(openStream, 5000);
    });

    eventSource.onerror = () => {
      if (stopped) return;
      onStatus?.('connecting', 'Reconnecting to FYERS stream...');
    };
  }

  (async () => {
    onStatus?.('connecting', `Loading ${symbol} candles...`);
    try {
      const bars = await fetchFyersHistory({ auth, symbol, timeframe });
      if (stopped) return;
      onHistory?.(bars);
    } catch (err) {
      if (!stopped) {
        onError?.(err.message || 'Failed to load FYERS history');
      }
    }

    if (stopped) return;

    openStream();
  })();

  return () => {
    stopped = true;
    clearTimeout(reconnectTimer);
    stopDirectWs?.();
    eventSource?.close();
  };
}

export function applyTickToBars(bars, tick, timeframe) {
  const step = TIMEFRAME_SECONDS[timeframe] || 900;
  const bucket = tick.timestampSec - (tick.timestampSec % step);
  const price = tick.ltp;

  if (bars.length === 0) {
    const firstBar = {
      time: bucket,
      open: tick.open ?? price,
      high: Math.max(tick.high ?? price, price),
      low: Math.min(tick.low ?? price, price),
      close: price,
      volume: tick.volume ?? 0,
    };
    bars.push(firstBar);
    return { isNewBar: true, bar: firstBar };
  }

  const last = bars[bars.length - 1];
  if (bucket < last.time) {
    return { isNewBar: false, bar: last };
  }
  if (bucket > last.time) {
    const newBar = {
      time: bucket,
      open: last.close,
      high: Math.max(last.close, price),
      low: Math.min(last.close, price),
      close: price,
      volume: 0,
    };
    bars.push(newBar);
    return { isNewBar: true, bar: newBar };
  }

  const updated = {
    time: last.time,
    open: last.open,
    high: Math.max(last.high, price),
    low: Math.min(last.low, price),
    close: price,
    volume: last.volume,
  };
  bars[bars.length - 1] = updated;
  return { isNewBar: false, bar: updated };
}

export async function fetchFyersOptionChain({ auth, symbol, strikecount = 10, timestamp = '' }) {
  const params = new URLSearchParams({
    symbol: symbol.trim(),
    strikecount: String(strikecount),
  });
  if (timestamp) {
    params.set('timestamp', String(timestamp));
  }

  const res = await fetch(`/fyers-api/data/options-chain-v3?${params.toString()}`, {
    method: 'GET',
    headers: buildHeaders(auth),
  });

  const json = await parseJsonResponse(res);
  const data = json?.data || {};
  const expiryData = Array.isArray(data.expiryData) ? data.expiryData : [];
  const rawChain = Array.isArray(data.optionsChain) ? data.optionsChain : [];

  let spotPrice = null;
  let spotSymbol = symbol;
  const strikeMap = new Map();

  for (const row of rawChain) {
    if (!row || typeof row !== 'object') continue;
    const strike = Number(row.strike_price);
    if (!Number.isFinite(strike) || strike <= 0 || !row.option_type) {
      if (Number.isFinite(Number(row.ltp))) {
        spotPrice = Number(row.ltp);
      } else if (Number.isFinite(Number(row.fp))) {
        spotPrice = Number(row.fp);
      }
      if (row.symbol) spotSymbol = row.symbol;
      continue;
    }

    if (!strikeMap.has(strike)) {
      strikeMap.set(strike, { strike, ce: null, pe: null });
    }
    const entry = strikeMap.get(strike);
    const sideData = {
      symbol: row.symbol,
      ltp: Number(row.ltp) || 0,
      volume: Number(row.volume) || 0,
      oi: Number(row.oi) || 0,
    };
    if (row.option_type === 'CE') entry.ce = sideData;
    else if (row.option_type === 'PE') entry.pe = sideData;
  }

  const strikes = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);
  return {
    spotPrice,
    spotSymbol,
    expiryData,
    strikes,
  };
}
