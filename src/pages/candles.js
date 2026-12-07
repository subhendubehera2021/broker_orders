export const CANDLES_HTML = `<!doctype html>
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
        <nav><a href="/">Live price</a><a href="/candles">24-hour candles</a><a href="/database">SQLite data</a></nav>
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
