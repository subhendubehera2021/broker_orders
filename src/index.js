import { findLiquiditySwings } from "../liquidity-swings-indicator.js";

const DELTA_API = "https://api.india.delta.exchange";
const DELTA_WS = "wss://public-socket.india.delta.exchange";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/candles") {
      return getCandles();
    }

    if (url.pathname === "/api/liquidity-swings") {
      return getLiquiditySwings(url);
    }

    if (url.pathname === "/api/ltp") {
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/ltp", request));
    }

    if (url.pathname === "/events") {
      const stub = env.BTC_LTP.get(env.BTC_LTP.idFromName("btc-usd"));
      return stub.fetch(new Request(url.origin + "/events", request));
    }

    return new Response(url.pathname === "/candles" ? CANDLES_HTML : INDEX_HTML, {
      headers: {
        "content-type": "text/html;charset=UTF-8",
        "cache-control": "no-store"
      }
    });
  }
};

async function getCandles() {
  const end = Math.floor(Date.now() / 60_000) * 60;
  const start = end - 24 * 60 * 60;
  const candles = await fetchDeltaCandles("1m", start, end);

  if (!candles) {
    return jsonResponse(
      { error: "Unable to load BTCUSD candle history from Delta Exchange" },
      502
    );
  }

  return jsonResponse({
    symbol: "BTCUSD",
    resolution: "1m",
    start,
    end,
    candles
  });
}

async function getLiquiditySwings(url) {
  const resolution = url.searchParams.get("resolution") ?? "15m";
  const pivotLookback = Number(url.searchParams.get("pivot") ?? 14);
  const allowedResolutions = new Set(["1m", "3m", "5m", "15m"]);
  const allowedPivots = new Set([5, 7, 14]);

  if (!allowedResolutions.has(resolution) || !allowedPivots.has(pivotLookback)) {
    return jsonResponse(
      { error: "Use a resolution of 1m, 3m, 5m, or 15m and a pivot of 5, 7, or 14" },
      400
    );
  }

  const candleSeconds = Number.parseInt(resolution, 10) * 60;
  const end = Math.floor(Date.now() / (candleSeconds * 1000)) * candleSeconds;
  const start = end - 24 * 60 * 60;
  const sourceCandles = await fetchDeltaCandles(resolution, start, end);

  if (!sourceCandles) {
    return jsonResponse(
      { error: `Unable to load ${resolution} BTCUSD history from Delta Exchange` },
      502
    );
  }

  const candles = sourceCandles.map(candle => ({
    time: Number(candle.time),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume)
  }));
  const validCandles = candles.every(candle =>
    Number.isSafeInteger(candle.time) &&
    [candle.open, candle.high, candle.low, candle.close, candle.volume]
      .every(Number.isFinite)
  );

  if (!validCandles) {
    return jsonResponse(
      { error: "Delta Exchange returned invalid 15-minute BTCUSD candles" },
      502
    );
  }

  return jsonResponse({
    symbol: "BTCUSD",
    resolution,
    pivotLookback,
    candleCount: candles.length,
    ...findLiquiditySwings(candles, pivotLookback)
  });
}

async function fetchDeltaCandles(resolution, start, end) {
  const params = new URLSearchParams({
    resolution,
    symbol: "BTCUSD",
    start: String(start),
    end: String(end)
  });
  const response = await fetch(`${DELTA_API}/v2/history/candles?${params}`, {
    headers: {
      accept: "application/json",
      "user-agent": "btc-ltp-dashboard/1.0"
    }
  });

  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    return null;
  }

  const body = await response.json();

  if (!body.success || !Array.isArray(body.result)) {
    return null;
  }

  return body.result
    .filter(candle => Number(candle.time) >= start && Number(candle.time) < end)
    .sort((left, right) => Number(left.time) - Number(right.time));
}

export class BtcLtpDurableObject {
  constructor(state) {
    this.state = state;
    this.clients = new Set();
    this.latest = null;
    this.socket = null;
    this.keepAliveTimer = null;
    this.reconnectTimer = null;
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/ltp") {
      return jsonResponse(this.latest ?? { symbol: "BTCUSD", status: "connecting" });
    }

    if (url.pathname === "/events") {
      return this.createSseResponse(request);
    }

    return new Response("Not found", { status: 404 });
  }

  async ensureConnected() {
    if (this.socket?.readyState === WebSocket.OPEN) return;
    if (this.reconnectTimer) return;

    await this.loadInitialTicker();
    await this.connectWebSocket();
  }

  async loadInitialTicker() {
    if (this.latest) return;

    try {
      const response = await fetch(`${DELTA_API}/v2/tickers/BTCUSD`);
      if (response.ok) {
        const body = await response.json();
        if (body.result) this.updateTicker(body.result);
      }
    } catch (error) {
      console.error("Delta REST bootstrap failed", error);
    }
  }

  async connectWebSocket() {
    if (this.socket?.readyState === WebSocket.OPEN) return;

    try {
      this.socket = new WebSocket(DELTA_WS);
      this.socket.addEventListener("open", () => {
        this.socket.send(JSON.stringify({
          type: "subscribe",
          payload: {
            channels: [
              { name: "trades", symbols: ["BTCUSD"] },
              { name: "ticker", symbols: ["BTCUSD"] }
            ]
          }
        }));
        this.startKeepAlive();
      });
      this.socket.addEventListener("message", event => this.handleMessage(event.data));
      this.socket.addEventListener("close", () => this.scheduleReconnect());
      this.socket.addEventListener("error", () => this.scheduleReconnect());
    } catch (error) {
      console.error("Delta WebSocket connection failed", error);
      this.scheduleReconnect();
    }
  }

  handleMessage(raw) {
    try {
      const message = JSON.parse(raw);

      if (message.type === "trades" && message.sy === "BTCUSD") {
        this.updateTicker({
          symbol: message.sy,
          ltp: message.p,
          timestamp: message.t
        });
        return;
      }

      if (message.type === "ticker") {
        for (const ticker of message.d ?? []) {
          if (ticker.s !== "BTCUSD") continue;
          this.updateTicker({
            symbol: ticker.s,
            close: ticker.ohlc?.[3],
            mark_price: ticker.m,
            timestamp: message.ts
          });
        }
        return;
      }

      const payload = message.data ?? message.payload ?? message;
      if (Array.isArray(payload)) {
        payload.forEach(ticker => this.updateTicker(ticker));
        return;
      }
      if (payload.symbol === "BTCUSD") {
        this.updateTicker(payload);
      }
    } catch (error) {
      console.error("Invalid Delta WebSocket message", error);
    }
  }

  updateTicker(ticker) {
    const ltp = firstNumber(
      ticker.ltp,
      ticker.last_price,
      ticker.close
    );
    if (ltp === null) return;

    this.latest = {
      symbol: "BTCUSD",
      ltp,
      mark_price: numberOrNull(ticker.mark_price) ?? this.latest?.mark_price ?? null,
      change_24h: numberOrNull(ticker.ltp_change_24h) ?? this.latest?.change_24h ?? null,
      timestamp: toIsoTimestamp(ticker.timestamp) ?? new Date().toISOString()
    };

    for (const send of this.clients) {
      try {
        send(`data: ${JSON.stringify(this.latest)}\n\n`);
      } catch {
        this.clients.delete(send);
      }
    }
  }

  createSseResponse(request) {
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    let closed = false;

    const send = async text => {
      if (closed) return;
      try {
        await writer.write(encoder.encode(text));
      } catch {
        closed = true;
        this.clients.delete(send);
      }
    };

    this.clients.add(send);
    send(`retry: 3000\n\ndata: ${JSON.stringify(this.latest ?? { symbol: "BTCUSD", status: "connecting" })}\n\n`);
    this.ensureConnected();

    request.signal?.addEventListener("abort", () => {
      closed = true;
      this.clients.delete(send);
      writer.close().catch(() => {});
    });

    return new Response(readable, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        "connection": "keep-alive",
        "x-content-type-options": "nosniff"
      }
    });
  }

  startKeepAlive() {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    this.keepAliveTimer = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ type: "ping" }));
      }
    }, 30_000);
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.socket = null;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      await this.connectWebSocket();
    }, 3_000);
  }
}

function firstNumber(...values) {
  for (const value of values) {
    const number = numberOrNull(value);
    if (number !== null) return number;
  }
  return null;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toIsoTimestamp(value) {
  const timestamp = numberOrNull(value);
  return timestamp === null ? null : new Date(timestamp / 1000).toISOString();
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json; charset=UTF-8",
      "cache-control": "no-store"
    }
  });
}

const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BTCUSD Live LTP</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: radial-gradient(circle at top, #18324d, #080d14 55%); color: #eef6ff; }
    main { width: min(560px, calc(100% - 32px)); padding: 32px; border: 1px solid #ffffff20; border-radius: 24px; background: #0d1624cc; box-shadow: 0 24px 80px #0008; }
    .eyebrow { color: #87a4c2; letter-spacing: .16em; font-size: 13px; text-transform: uppercase; }
    h1 { margin: 8px 0 28px; font-size: 22px; }
    .ltp { margin: 0; font-size: clamp(48px, 12vw, 76px); font-variant-numeric: tabular-nums; line-height: 1; }
    .meta { display: flex; gap: 12px; margin-top: 24px; color: #a9bdd3; }
    .badge { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; font-size: 13px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #f5b642; box-shadow: 0 0 14px currentColor; }
    .dot.live { background: #52d9a2; color: #52d9a2; }
  </style>
</head>
<body>
  <main>
    <div class="eyebrow">Delta Exchange</div>
    <h1>BTCUSD Perpetual LTP</h1>
    <nav><a href="/">Live price</a><a href="/candles">Last 24 hours · 1 minute</a></nav>
    <p class="ltp" id="ltp">Connecting...</p>
    <div class="meta">
      <span id="mark"></span>
      <span class="badge"><span class="dot" id="dot"></span><span id="status">Connecting</span></span>
    </div>
  </main>
  <script>
    const ltp = document.querySelector("#ltp");
    const mark = document.querySelector("#mark");
    const status = document.querySelector("#status");
    const dot = document.querySelector("#dot");
    const source = new EventSource("/events");

    source.onmessage = event => {
      const data = JSON.parse(event.data);
      if (typeof data.ltp === "number") {
        ltp.textContent = "$" + data.ltp.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });
        mark.textContent = data.mark_price ? "Mark $" + data.mark_price.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "";
        status.textContent = "Live";
        dot.classList.add("live");
      } else {
        status.textContent = "Connecting";
      }
    };

    source.onerror = () => {
      status.textContent = "Reconnecting";
      dot.classList.remove("live");
    };
  </script>
</body>
</html>`;

const CANDLES_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BTCUSD 1-minute candles</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: radial-gradient(circle at top, #18324d, #080d14 55%); color: #eef6ff; }
    main { width: min(1120px, calc(100% - 32px)); margin: 40px auto; padding: 28px; border: 1px solid #ffffff20; border-radius: 20px; background: #0d1624ed; box-shadow: 0 24px 80px #0008; }
    header { display: flex; flex-wrap: wrap; align-items: end; gap: 16px; justify-content: space-between; margin-bottom: 20px; }
    .eyebrow { color: #87a4c2; letter-spacing: .16em; font-size: 13px; text-transform: uppercase; }
    h1 { margin: 8px 0 0; font-size: clamp(22px, 5vw, 30px); }
    nav { display: flex; gap: 16px; margin-top: 18px; }
    a { color: #85c7ff; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .actions { display: flex; align-items: center; gap: 14px; color: #a9bdd3; font-size: 13px; }
    button { border: 1px solid #ffffff30; border-radius: 8px; padding: 9px 13px; background: #18324d; color: #eef6ff; font: inherit; cursor: pointer; }
    button:disabled { opacity: .6; cursor: wait; }
    .swing-control { display: grid; gap: 4px; }
    select { border: 1px solid #ffffff30; border-radius: 8px; padding: 8px 10px; background: #142337; color: #eef6ff; font: inherit; }
    .table-wrap { max-height: 72vh; overflow: auto; border: 1px solid #ffffff18; border-radius: 10px; }
    table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; white-space: nowrap; }
    th, td { padding: 11px 14px; border-bottom: 1px solid #ffffff12; text-align: right; }
    th { position: sticky; top: 0; z-index: 1; background: #142337; color: #a9bdd3; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
    th:first-child, td:first-child { text-align: left; }
    tbody tr:hover { background: #ffffff09; }
    .message { padding: 16px; color: #a9bdd3; }
    .message.error { color: #ff9a9a; }
    .swing-section { margin-top: 32px; }
    .swing-heading { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 16px; margin-bottom: 12px; }
    .swing-heading h2 { margin: 8px 0 0; font-size: 22px; }
    .attribution { display: block; margin: 12px 0; color: #87a4c2; font-size: 12px; line-height: 1.5; }
    .status-qualified { color: #52d9a2; }
    .status-broken { color: #ff9a9a; }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <div class="eyebrow">Delta Exchange · BTCUSD Perpetual</div>
        <h1>Last 24 hours · 1-minute candles</h1>
        <nav><a href="/">Live price</a><a href="/candles">24-hour candles</a></nav>
      </div>
      <div class="actions">
        <span id="updated" aria-live="polite">Loading candles…</span>
        <button id="refresh" type="button">Refresh</button>
      </div>
    </header>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Time</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Volume</th></tr></thead>
        <tbody id="candles"></tbody>
      </table>
      <div class="message" id="message" hidden></div>
    </div>
    <section class="swing-section">
      <header class="swing-heading">
        <div>
          <div class="eyebrow">BTCUSD Perpetual</div>
          <h2>Liquidity swings</h2>
        </div>
        <div class="actions">
          <span id="swing-updated" aria-live="polite">Loading swings…</span>
          <label class="swing-control">Interval
            <select id="swing-resolution">
              <option value="1m">1 minute</option>
              <option value="3m">3 minutes</option>
              <option value="5m">5 minutes</option>
              <option value="15m" selected>15 minutes</option>
            </select>
          </label>
          <label class="swing-control">Pivot points
            <select id="swing-pivot">
              <option value="5">5</option>
              <option value="7">7</option>
              <option value="14" selected>14</option>
            </select>
          </label>
          <button id="refresh-swings" type="button">Refresh swings</button>
        </div>
      </header>
      <p id="swing-config">Pivot points are counted on each side. A swing is confirmed after the selected number of following candles.</p>
      <small class="attribution">
        Adapted from Liquidity Swings by LuxAlgo. Noncommercial use under
        <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener noreferrer">CC BY-NC-SA 4.0</a>.
      </small>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Side</th><th>Pivot time</th><th>Confirmed</th><th>Level</th><th>Zone</th><th>Intersections</th><th>Intersection volume</th><th>Status</th></tr></thead>
          <tbody id="swings"></tbody>
        </table>
        <div class="message" id="swing-message" hidden></div>
      </div>
    </section>
  </main>
  <script>
    const body = document.querySelector("#candles");
    const message = document.querySelector("#message");
    const updated = document.querySelector("#updated");
    const refresh = document.querySelector("#refresh");
    const swingsBody = document.querySelector("#swings");
    const swingMessage = document.querySelector("#swing-message");
    const swingUpdated = document.querySelector("#swing-updated");
    const refreshSwings = document.querySelector("#refresh-swings");
    const swingResolution = document.querySelector("#swing-resolution");
    const swingPivot = document.querySelector("#swing-pivot");
    const swingConfig = document.querySelector("#swing-config");

    async function loadCandles() {
      refresh.disabled = true;
      updated.textContent = "Loading candles…";
      message.hidden = true;

      try {
        const response = await fetch("/api/candles", { cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load candle history");

        body.replaceChildren();
        for (const candle of result.candles.slice().reverse()) {
          const row = document.createElement("tr");
          const values = [
            new Date(Number(candle.time) * 1000).toLocaleString(),
            Number(candle.open).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            Number(candle.high).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            Number(candle.low).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            Number(candle.close).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            Number(candle.volume).toLocaleString(undefined, { maximumFractionDigits: 4 })
          ];
          for (const value of values) {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.append(cell);
          }
          body.append(row);
        }

        updated.textContent = result.candles.length + " candles · Updated " + new Date().toLocaleTimeString();
      } catch (error) {
        message.textContent = error.message;
        message.classList.add("error");
        message.hidden = false;
        updated.textContent = "Update failed";
      } finally {
        refresh.disabled = false;
      }
    }

    async function loadLiquiditySwings() {
      refreshSwings.disabled = true;
      swingUpdated.textContent = "Loading swings…";
      swingMessage.hidden = true;
      swingMessage.classList.remove("error");

      try {
        const params = new URLSearchParams({
          resolution: swingResolution.value,
          pivot: swingPivot.value
        });
        const response = await fetch("/api/liquidity-swings?" + params, { cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load liquidity swings");

        const swings = [
          ...result.highs.map(swing => ({ ...swing, side: "High" })),
          ...result.lows.map(swing => ({ ...swing, side: "Low" }))
        ].sort((left, right) => right.pivotTime - left.pivotTime);
        swingsBody.replaceChildren();

        for (const swing of swings) {
          const row = document.createElement("tr");
          const values = [
            swing.side,
            new Date(swing.pivotTime * 1000).toLocaleString(),
            new Date(swing.confirmedAt * 1000).toLocaleString(),
            Number(swing.level).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            Number(swing.zoneTop).toLocaleString(undefined, { maximumFractionDigits: 2 }) +
              " – " +
              Number(swing.zoneBottom).toLocaleString(undefined, { maximumFractionDigits: 2 }),
            String(swing.intersectionCount),
            Number(swing.intersectionVolume).toLocaleString(undefined, { maximumFractionDigits: 4 }),
            swing.status
          ];
          for (const value of values) {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.append(cell);
          }
          row.lastElementChild.classList.add("status-" + swing.status);
          swingsBody.append(row);
        }

        swingUpdated.textContent = swings.length + " swings · " + result.candleCount +
          " " + result.resolution + " candles · Updated " + new Date().toLocaleTimeString();
        swingConfig.textContent = "Pivot lookback: " + result.pivotLookback +
          " candles on each side. Swings are confirmed after the " +
          result.pivotLookback + " following candles.";
        if (swings.length === 0) {
          swingMessage.textContent = "No confirmed pivot swings in the current 24-hour window.";
          swingMessage.hidden = false;
        }
      } catch (error) {
        swingMessage.textContent = error.message;
        swingMessage.classList.add("error");
        swingMessage.hidden = false;
        swingUpdated.textContent = "Update failed";
      } finally {
        refreshSwings.disabled = false;
      }
    }

    refresh.addEventListener("click", loadCandles);
    refreshSwings.addEventListener("click", loadLiquiditySwings);
    swingResolution.addEventListener("change", loadLiquiditySwings);
    swingPivot.addEventListener("change", loadLiquiditySwings);
    loadCandles();
    loadLiquiditySwings();
    setInterval(loadCandles, 60_000);
    setInterval(loadLiquiditySwings, 60_000);
  </script>
</body>
</html>`;
