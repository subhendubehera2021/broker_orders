export const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BTCUSD Live LTP</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: radial-gradient(circle at top, #18324d, #080d14 55%); color: #eef6ff; }
    main { width: min(920px, calc(100% - 32px)); margin: 32px auto; padding: 32px; border: 1px solid #ffffff20; border-radius: 24px; background: #0d1624cc; box-shadow: 0 24px 80px #0008; }
    .eyebrow { color: #87a4c2; letter-spacing: .16em; font-size: 13px; text-transform: uppercase; }
    h1 { margin: 8px 0 28px; font-size: 22px; }
    .ltp { margin: 0; font-size: clamp(48px, 12vw, 76px); font-variant-numeric: tabular-nums; line-height: 1; }
    .meta { display: flex; gap: 12px; margin-top: 24px; color: #a9bdd3; }
    .badge { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; font-size: 13px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #f5b642; box-shadow: 0 0 14px currentColor; }
    .dot.live { background: #52d9a2; color: #52d9a2; }
    .sse-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 16px; }
    nav { display: flex; flex-wrap: wrap; gap: 16px; margin: 18px 0 28px; }
    a { color: #85c7ff; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .panel { margin-top: 28px; padding: 20px; border: 1px solid #ffffff18; border-radius: 14px; background: #101b2a; }
    .panel-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    h2 { margin: 0; font-size: 18px; }
    .muted, .panel-status { color: #a9bdd3; font-size: 13px; }
    .table-wrap { margin-top: 14px; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; text-align: left; font-size: 14px; }
    th, td { padding: 10px 8px; border-bottom: 1px solid #ffffff12; white-space: nowrap; }
    th { color: #a9bdd3; font-size: 12px; text-transform: uppercase; }
    .swing-tracking { color: #f5b642; }
    .swing-qualified { color: #52d9a2; }
    .swing-order-button { padding: 7px 10px; }
    .errors { display: grid; gap: 10px; margin: 16px 0 0; padding: 0; list-style: none; }
    .error-item { padding: 12px; border-left: 3px solid #ff7272; border-radius: 6px; background: #ff72720d; overflow-wrap: anywhere; }
    .error-meta { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 5px; color: #ffb0b0; font-size: 12px; }
    .error-message { color: #e8caca; font-size: 13px; }
    button { border: 1px solid #ffffff30; border-radius: 8px; padding: 9px 13px; background: #18324d; color: #eef6ff; font: inherit; cursor: pointer; }
    button:disabled { opacity: .6; cursor: wait; }
    .notice { margin: 12px 0 0; color: #a9bdd3; font-size: 13px; }
    .notice.error { color: #ff9a9a; }
    @media (max-width: 600px) { main { padding: 22px; } .panel { padding: 15px; } }
  </style>
</head>
<body>
  <main>
    <div class="eyebrow">Delta Exchange</div>
    <h1>BTCUSD Perpetual LTP</h1>
    <nav><a href="/">Live price</a><a href="/candles">Last 24 hours · 1 minute</a><a href="/database">SQLite data / sign in</a></nav>
    <p class="ltp" id="ltp">Connecting...</p>
    <div class="meta">
      <span id="mark"></span>
      <span class="badge"><span class="dot" id="dot"></span><span id="status">Connecting</span></span>
    </div>
    <div class="sse-controls">
      <button id="sse-toggle" type="button" aria-pressed="true">Disable SSE</button>
      <span class="muted">Stops live updates in this browser only; feed and trading continue.</span>
    </div>
    <section class="panel" aria-labelledby="swings-heading">
      <div class="panel-heading">
        <h2 id="swings-heading">Latest active liquidity swings</h2>
        <span class="panel-status" id="swings-status" aria-live="polite">Loading…</span>
      </div>
      <p class="muted">Most recent unbroken high and low levels for 1m/14 and 15m/14.</p>
      <p class="muted">Place live orders through Delta. Order size is set by the Worker; sign in via SQLite data first.</p>
      <p class="notice" id="swing-order-notice" aria-live="polite"></p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Interval</th><th>Side</th><th>Pivot time</th><th>Level</th><th>Status</th><th>Order</th></tr></thead>
          <tbody id="running-swings"></tbody>
        </table>
      </div>
    </section>
    <section class="panel" aria-labelledby="smc-heading">
      <div class="panel-heading">
        <h2 id="smc-heading">SMC strategy test · signal-only</h2>
      </div>
      <p class="muted">Uses 15m structure bias, a 1m/14 liquidity sweep, 1m/2 structure shift, then a 50% FVG retest. Stop is 10 points beyond the sweep; target is the nearer of 2R or the next unbroken 1m swing.</p>
      <p class="muted">Signals are saved in SQLite under <strong>SMC test signals</strong>. This test does not place orders or use DELTA_ORDER_SIZE. Existing 1m/14 automatic entries are unaffected. <a href="/database">Sign in to view the signal log.</a></p>
    </section>
    <section class="panel" aria-labelledby="errors-heading">
      <div class="panel-heading">
        <h2 id="errors-heading">API errors <span id="error-count">(0)</span></h2>
        <button id="clear-errors" type="button">Clear error history</button>
      </div>
      <p class="muted">Errors are held in Durable Object memory and may be lost when it restarts. Showing the most recent 500.</p>
      <p class="notice" id="errors-notice" aria-live="polite"></p>
      <ol class="errors" id="errors-list"></ol>
    </section>
  </main>
  <script>
    const ltp = document.querySelector("#ltp");
    const mark = document.querySelector("#mark");
    const status = document.querySelector("#status");
    const dot = document.querySelector("#dot");
    const sseToggle = document.querySelector("#sse-toggle");
    const swingsBody = document.querySelector("#running-swings");
    const swingsStatus = document.querySelector("#swings-status");
    const swingOrderNotice = document.querySelector("#swing-order-notice");
    const errorsList = document.querySelector("#errors-list");
    const errorCount = document.querySelector("#error-count");
    const errorsNotice = document.querySelector("#errors-notice");
    const clearErrors = document.querySelector("#clear-errors");
    let source = null;

    function setSseEnabled(enabled) {
      sseToggle.textContent = enabled ? "Disable SSE" : "Enable SSE";
      sseToggle.setAttribute("aria-pressed", String(enabled));
      if (!enabled) {
        source?.close();
        source = null;
        status.textContent = "SSE disabled";
        dot.classList.remove("live");
        return;
      }

      status.textContent = "Connecting";
      dot.classList.remove("live");
      const connection = new EventSource("/events");
      source = connection;
      connection.onmessage = event => {
        if (source !== connection) return;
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
      connection.onerror = () => {
        if (source !== connection) return;
        status.textContent = "Reconnecting";
        dot.classList.remove("live");
      };
    }

    sseToggle.addEventListener("click", () => {
      setSseEnabled(source === null);
    });
    setSseEnabled(true);

    async function readJson(path, options) {
      const response = await fetch(path, { cache: "no-store", ...options });
      let result;
      try {
        result = await response.json();
      } catch {
        throw new Error("Request returned invalid JSON (HTTP " + response.status + ")");
      }
      if (!response.ok) throw new Error(result.error || "Request failed (HTTP " + response.status + ")");
      return result;
    }

    async function loadRunningSwings() {
      swingsStatus.textContent = "Refreshing…";
      const resolutions = ["1m", "15m"];
      const results = await Promise.allSettled(resolutions.map(resolution =>
        readJson("/api/liquidity-swings?resolution=" + resolution + "&pivot=14")
      ));
      const rows = [];
      const failures = [];

      results.forEach((result, index) => {
        if (result.status === "rejected") {
          failures.push(resolutions[index] + ": " + result.reason.message);
          return;
        }
        for (const [collection, side] of [["highs", "High"], ["lows", "Low"]]) {
          const swings = result.value[collection];
          if (!Array.isArray(swings)) {
            failures.push(resolutions[index] + ": invalid swing data");
            continue;
          }
          const latest = swings
            .filter(swing => swing.status !== "broken")
            .sort((left, right) => right.pivotTime - left.pivotTime)[0];
          if (latest) rows.push({ ...latest, resolution: resolutions[index], side });
        }
      });

      swingsBody.replaceChildren();
      rows.sort((left, right) => right.pivotTime - left.pivotTime);
      for (const swing of rows) {
        const row = document.createElement("tr");
        const values = [
          swing.resolution + "/14",
          swing.side,
          new Date(swing.pivotTime * 1000).toLocaleString(),
          Number(swing.level).toLocaleString(undefined, { maximumFractionDigits: 2 }),
          swing.status
        ];
        for (const value of values) {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.append(cell);
        }
        row.children[4].classList.add("swing-" + swing.status);
        const actionCell = document.createElement("td");
        const placeButton = document.createElement("button");
        placeButton.type = "button";
        placeButton.className = "swing-order-button";
        placeButton.textContent = "Place live order";
        placeButton.addEventListener("click", () => placeSwingOrder(swing, placeButton));
        actionCell.append(placeButton);
        row.append(actionCell);
        swingsBody.append(row);
      }
      if (rows.length === 0) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 6;
        cell.textContent = "No active swings in the latest 24-hour data.";
        row.append(cell);
        swingsBody.append(row);
      }
      swingsStatus.textContent = failures.length
        ? failures.join(" · ")
        : "Updated " + new Date().toLocaleTimeString();
    }

    function createSwingOrder(swing) {
      const isHigh = swing.side === "High";
      const level = Number(swing.level);
      const pivotTime = Number(swing.pivotTime);
      if (
        !["1m", "15m"].includes(swing.resolution) ||
        (!isHigh && swing.side !== "Low") ||
        !Number.isSafeInteger(pivotTime) ||
        pivotTime <= 0 ||
        !Number.isFinite(level) ||
        level <= 0
      ) {
        throw new Error("Swing data is invalid; refresh the page and try again.");
      }

      const clientOrderSuffix = pivotTime * 2 + (isHigh ? 0 : 1);
      const limitPrice = level + (isHigh ? 10 : -10);
      if (!Number.isSafeInteger(clientOrderSuffix) || limitPrice <= 0) {
        throw new Error("Swing order details are invalid; refresh the page and try again.");
      }

      return {
        product_id: 27,
        client_order_id: swing.resolution + "14_" + clientOrderSuffix,
        side: isHigh ? "buy" : "sell",
        order_type: "limit_order",
        stop_order_type: "stop_loss_order",
        stop_price: String(level),
        limit_price: String(limitPrice),
        stop_trigger_method: "last_traded_price",
        time_in_force: "gtc",
        reduce_only: false
      };
    }

    async function placeSwingOrder(swing, button) {
      let order;
      try {
        order = createSwingOrder(swing);
      } catch (error) {
        swingOrderNotice.textContent = error.message;
        swingOrderNotice.classList.add("error");
        return;
      }

      const level = Number(swing.level);
      const limitPrice = Number(order.limit_price);
      if (!window.confirm(
        "Place a LIVE " + order.side.toUpperCase() + " stop-limit order on Delta?\\n" +
        "Trigger: " + level.toLocaleString() + "\\n" +
        "Limit: " + limitPrice.toLocaleString() + "\\n" +
        "Size: configured by the Worker"
      )) {
        return;
      }

      button.disabled = true;
      swingOrderNotice.textContent = "Submitting live order…";
      swingOrderNotice.classList.remove("error");
      try {
        const response = await fetch("/api/exchange/orders", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(order)
        });
        let result;
        try {
          result = await response.json();
        } catch {
          throw new Error("Order endpoint returned invalid JSON (HTTP " + response.status + ")");
        }
        if (response.status === 409) {
          swingOrderNotice.textContent =
            result.error || "This swing order was already attempted; no new order was sent.";
          return;
        }
        if (response.status === 401) {
          swingOrderNotice.textContent =
            "Sign in via SQLite data first to place a live order. No order was sent.";
          swingOrderNotice.classList.add("error");
          return;
        }
        if (!response.ok) {
          throw new Error(result.error || "Order request failed (HTTP " + response.status + ")");
        }
        const attemptId = response.headers.get("x-order-attempt-id");
        swingOrderNotice.textContent =
          "Live order submitted to the gateway." +
          (attemptId ? " Attempt ID: " + attemptId + "." : "") +
          " Check SQLite data → Order attempts for its status.";
      } catch (error) {
        swingOrderNotice.textContent =
          error.message + " Check Order attempts before trying again.";
        swingOrderNotice.classList.add("error");
      } finally {
        button.disabled = false;
      }
    }

    async function loadApiErrors() {
      const result = await readJson("/api/monitoring/errors");
      if (!Array.isArray(result.errors)) throw new Error("Invalid API error history response");
      errorsList.replaceChildren();
      errorCount.textContent = "(" + result.errors.length + ")";
      for (const error of result.errors) {
        const item = document.createElement("li");
        item.className = "error-item";
        const meta = document.createElement("div");
        meta.className = "error-meta";
        const endpoint = document.createElement("span");
        endpoint.textContent = error.method + " " + error.endpoint +
          (error.status === null ? "" : " · HTTP " + error.status);
        const occurredAt = document.createElement("time");
        occurredAt.dateTime = error.occurredAt;
        occurredAt.textContent = new Date(error.occurredAt).toLocaleString();
        const message = document.createElement("div");
        message.className = "error-message";
        message.textContent = error.message;
        meta.append(endpoint, occurredAt);
        item.append(meta, message);
        errorsList.append(item);
      }
      if (result.errors.length === 0) {
        const item = document.createElement("li");
        item.className = "muted";
        item.textContent = "No API errors recorded in memory.";
        errorsList.append(item);
      }
    }

    async function refreshMonitoring() {
      try {
        await loadApiErrors();
        errorsNotice.textContent = "";
        errorsNotice.classList.remove("error");
      } catch (error) {
        errorsNotice.textContent = error.message;
        errorsNotice.classList.add("error");
      }
      try {
        await loadRunningSwings();
      } catch (error) {
        swingsStatus.textContent = error.message;
      }
    }

    async function refreshApiErrors() {
      try {
        await loadApiErrors();
        errorsNotice.textContent = "";
        errorsNotice.classList.remove("error");
      } catch (error) {
        errorsNotice.textContent = error.message;
        errorsNotice.classList.add("error");
      }
    }

    clearErrors.addEventListener("click", async () => {
      clearErrors.disabled = true;
      errorsNotice.textContent = "";
      errorsNotice.classList.remove("error");
      try {
        const result = await readJson("/api/monitoring/errors/clear", { method: "POST" });
        await loadApiErrors();
        errorsNotice.textContent = result.cleared + " in-memory error(s) cleared.";
      } catch (error) {
        errorsNotice.textContent = error.message + " Sign in via SQLite data first.";
        errorsNotice.classList.add("error");
      } finally {
        clearErrors.disabled = false;
      }
    });

    refreshMonitoring();
    setInterval(refreshApiErrors, 10_000);
    setInterval(refreshMonitoring, 60_000);
  </script>
</body>
</html>`;
