export const BOS_RETEST_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0b1020">
  <title>BTC BOS Retest Backtest</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, ui-sans-serif, system-ui, sans-serif; background: #0b1020; color: #e7ebf3; }
    * { box-sizing: border-box; }
    body { margin: 0; min-width: 320px; background: radial-gradient(ellipse at 75% -20%, #1b2b4a 0, transparent 48%), #0b1020; }
    main { width: min(1120px, calc(100% - 32px)); margin: 0 auto; padding: 40px 0 64px; }
    .eyebrow { color: #8ea6ce; font-size: 12px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }
    h1 { margin: 10px 0 8px; font-size: clamp(30px, 5vw, 44px); letter-spacing: -.04em; }
    h2 { margin: 0 0 16px; font-size: 17px; }
    .intro, .rules { color: #9daac0; line-height: 1.65; }
    .intro { max-width: 760px; margin: 0; }
    .rules { margin: 16px 0 0; font-size: 12px; }
    a { color: #a4bcff; }
    .panel { margin-top: 24px; padding: 22px; border: 1px solid #27334a; border-radius: 16px; background: rgba(17, 25, 43, .9); }
    .controls { display: grid; grid-template-columns: 1fr 1fr 1fr auto; gap: 14px; align-items: end; }
    label { display: grid; gap: 8px; color: #9daac0; font-size: 13px; }
    input, button { min-height: 44px; border: 1px solid #35445f; border-radius: 9px; font: inherit; }
    input { padding: 0 12px; background: #0d1424; color: #e7ebf3; color-scheme: dark; }
    button { padding: 0 20px; border: 0; background: #87a9ff; color: #0c1425; cursor: pointer; font-weight: 750; }
    button:disabled { cursor: wait; opacity: .65; }
    .toggle { display: flex; align-items: center; gap: 10px; margin-top: 16px; color: #d7dfef; cursor: pointer; font-size: 13px; }
    .toggle input { width: 18px; min-height: 18px; height: 18px; margin: 0; accent-color: #87a9ff; }
    .status { min-height: 24px; margin: 16px 0 0; color: #9daac0; font-size: 13px; }
    .error { color: #ff9a9a; }
    .profit { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .profit small, .profit span { display: block; color: #8190a8; font-size: 12px; }
    .profit strong { display: block; margin-top: 5px; font-size: 30px; font-variant-numeric: tabular-nums; }
    .summary { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-top: 16px; }
    .card { padding: 18px; border: 1px solid #27334a; border-radius: 14px; background: #11192b; }
    .card h3 { margin: 0 0 14px; font-size: 14px; }
    .metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    .metric small { display: block; margin-bottom: 5px; color: #8190a8; font-size: 11px; }
    .metric strong { font-size: 16px; font-variant-numeric: tabular-nums; }
    .green { color: #4bd4a3; }
    .red { color: #ff8791; }
    .gold { color: #f2c56b; }
    .table-wrap { overflow-x: auto; border: 1px solid #27334a; border-radius: 11px; }
    table { width: 100%; min-width: 1450px; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
    th, td { padding: 11px 12px; border-bottom: 1px solid #222d42; text-align: left; white-space: nowrap; }
    th { color: #8190a8; background: #11192b; font-size: 11px; }
    tr:last-child td { border-bottom: 0; }
    .empty { padding: 28px; color: #8190a8; text-align: center; }
    footer { margin-top: 18px; color: #718099; font-size: 11px; line-height: 1.6; }
    @media (max-width: 700px) {
      main { padding-top: 28px; }
      .controls { grid-template-columns: 1fr 1fr; }
      .controls button { grid-column: 1 / -1; }
      .summary { grid-template-columns: 1fr; }
      .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  </style>
</head>
<body>
  <main>
    <div class="eyebrow">BTCUSD · Delta Exchange · SMC structure continuation</div>
    <h1>Break of structure + retest</h1>
    <p class="intro">Test a 5-minute close through the latest confirmed swing, then require a retest and 1-minute confirmation before entry. This is a strategy hypothesis to measure—not a claim of profitability.</p>
    <p><a href="/">← Back to strategy dashboard</a> · <a href="/sweep-reversal">Liquidity sweep reversal</a></p>

    <section class="panel">
      <h2>Backtest range</h2>
      <form id="form" class="controls">
        <label>From (UTC, inclusive)<input id="start-date" type="date" required></label>
        <label>Through (UTC, inclusive)<input id="end-date" type="date" required></label>
        <label>Quantity (BTC)<input id="quantity" type="number" min="0.001" step="0.001" value="0.118" required></label>
        <button id="run" type="submit">Run backtest</button>
      </form>
      <p class="rules">Long BOS: a 5m candle closes above the latest confirmed swing high; short BOS mirrors below the latest swing low. Wait up to 20 subsequent 5m candles for a retest that touches the level and closes back on the breakout side. The next 5m candle must also close on that side without touching the retest stop; enter at the first 1m open after that 5m confirmation closes. Stop is beyond the retest 5m candle wick. There is no fixed take-profit: after +1R, the stop moves to breakeven (when enabled), then trails newly confirmed 5m swing lows for longs or swing highs for shorts, tightening only. This leaves room for large moves but can give back open profit. Only 1m candles after entry are used for exits. A setup is cancelled if a 5m candle closes back through the level or the retest stop is hit before entry.</p>
      <label class="toggle"><input id="volume-filter" type="checkbox" checked> Require BOS volume ≥ 1.5× the average of the previous 20 completed 5m candles</label>
      <label class="toggle"><input id="breakeven" type="checkbox" checked> Move stop to entry after +1R before structure trailing</label>
      <p id="status" class="status" role="status" aria-live="polite">Choose a UTC range up to 365 days and run the backtest.</p>
    </section>

    <section id="results" hidden>
      <div id="profit" class="panel profit"></div>
      <div id="summaries" class="summary"></div>
      <section class="panel">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:14px">
          <h2 style="margin:0">BOS retest trades</h2><span id="meta" style="color:#8190a8;font-size:12px"></span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Strategy</th><th>Entry time (local)</th><th>BOS time (UTC)</th><th>BOS relative volume</th><th>Retest time (UTC)</th><th>Entry fill</th><th>Broken swing</th><th>Initial stop</th><th>Active stop</th><th>Dynamic target</th><th>Outcome</th><th>Initial SL %</th><th>Max favorable before stop</th><th>Return</th><th>Net P&amp;L (USD)</th></tr></thead>
            <tbody id="rows"></tbody>
          </table>
          <div id="empty" class="empty" hidden>No confirmed BOS-and-retest entries in this range.</div>
        </div>
      </section>
    </section>
    <footer>Uses OHLCV history, not tick data. Includes 4-point adverse slippage and a 0.05% fee on buy fills only. Funding and capital sizing are excluded. Results are simulated, and do not guarantee future profitability.</footer>
  </main>
  <script>
    const DAY = 86400000;
    const today = new Date();
    const startInput = document.querySelector("#start-date");
    const endInput = document.querySelector("#end-date");
    const quantityInput = document.querySelector("#quantity");
    const volumeFilterInput = document.querySelector("#volume-filter");
    const breakevenInput = document.querySelector("#breakeven");
    const form = document.querySelector("#form");
    const runButton = document.querySelector("#run");
    const status = document.querySelector("#status");
    const results = document.querySelector("#results");
    const profit = document.querySelector("#profit");
    const summaries = document.querySelector("#summaries");
    const rows = document.querySelector("#rows");
    const empty = document.querySelector("#empty");
    const meta = document.querySelector("#meta");
    const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
    let latest = null;
    endInput.value = today.toISOString().slice(0, 10);
    startInput.value = new Date(today.getTime() - 6 * DAY).toISOString().slice(0, 10);
    endInput.max = endInput.value;
    startInput.max = endInput.value;

    const localTime = (seconds) => new Intl.DateTimeFormat(undefined, {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).format(new Date(seconds * 1000));
    const utcTime = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ");
    const price = (value) => Number(value).toLocaleString("en-US", {
      minimumFractionDigits: 2, maximumFractionDigits: 2
    });
    const percent = (value) => (value > 0 ? "+" : "") + Number(value).toFixed(2) + "%";
    const usd = (value) => new Intl.NumberFormat("en-US", {
      style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2
    }).format(value);
    const safeText = (value) => String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);

    function render(body) {
      const selectedVolumeVariant = volumeFilterInput.checked
        ? body.volumeVariant
        : body;
      const data = breakevenInput.checked
        ? selectedVolumeVariant.breakevenVariant ?? body.breakevenVariant
        : selectedVolumeVariant;
      const quantity = Number(quantityInput.value);
      const total = data.trades.reduce((sum, trade) => sum + trade.netProfitPerBtc * quantity, 0);
      profit.innerHTML = '<div><small>Net P&amp;L · ' +
        (data.breakevenAt1R ? '1R breakeven on' : 'breakeven off') +
        '</small><strong class="' + (total >= 0 ? "green" : "red") + '">' + usd(total) +
        '</strong><span>For ' + quantity.toFixed(3) + ' BTC · buy fee ' + data.feePercent + '%</span></div>';
      summaries.innerHTML = data.strategies.map((strategy) => {
        const net = data.trades.filter((trade) =>
          trade.side === strategy.strategy.split("_")[0]
        ).reduce((sum, trade) => sum + trade.netProfitPerBtc * quantity, 0);
        const sideClass = strategy.strategy.startsWith("long_") ? "green" : "red";
        return '<article class="card"><h3 class="' + sideClass + '">' + safeText(strategy.strategy) +
          '</h3><div class="metrics">' +
          '<div class="metric"><small>Trades</small><strong>' + strategy.totalTrades + '</strong></div>' +
          '<div class="metric"><small>Structure-trail exits</small><strong>' + strategy.trailingExits + '</strong></div>' +
          '<div class="metric"><small>Initial stops</small><strong>' + strategy.stopHits + '</strong></div>' +
          '<div class="metric"><small>Breakeven exits</small><strong>' + strategy.breakevenExits + '</strong></div>' +
          '<div class="metric"><small>Still running</small><strong>' + strategy.openTrades + '</strong></div>' +
          '<div class="metric"><small>Net P&amp;L</small><strong class="' + (net >= 0 ? "green" : "red") + '">' +
          usd(net) + '</strong></div></div></article>';
      }).join("");
      rows.innerHTML = [...data.trades].reverse().map((trade) => {
        const outcome = trade.exitReason === "structure_trail" ? "TRAIL" :
          trade.exitReason === "breakeven" ? "BREAKEVEN" :
            trade.status === "stop" ? "STOP" : "RUNNING";
        const exitPrice = trade.status === "open" ? trade.markPrice : trade.exitPrice;
        const returnPct = trade.status === "open" ? trade.unrealizedReturnPercent : trade.returnPercent;
        const tradeNet = trade.netProfitPerBtc * quantity;
        const outcomeClass = outcome === "TRAIL" ? "green" :
          outcome === "STOP" ? "red" : "gold";
        return '<tr><td class="' + (trade.side === "long" ? "green" : "red") + '">' +
          safeText(trade.strategy) + '</td><td>' + localTime(trade.entryTime) + '</td>' +
          '<td>' + utcTime(trade.breakoutTime) + '</td><td>' +
          (trade.relativeBreakoutVolume === null || trade.relativeBreakoutVolume === undefined
            ? "N/A"
            : Number(trade.relativeBreakoutVolume).toFixed(2) + "×") +
          '</td><td>' + utcTime(trade.retestTime) + '</td>' +
          '<td>' + price(trade.entryPrice) + '</td><td>' + price(trade.sweepLevel) + '</td>' +
          '<td>' + price(trade.stopPrice) + '</td><td>' +
          (trade.stopActive ? price(trade.currentStopPrice) : "Pending") + '</td>' +
          '<td>Structure trailing</td>' +
          '<td class="' + outcomeClass + '">' + outcome + ' · ' + price(exitPrice) + '</td>' +
          '<td>' + percent(-trade.initialStopLossPercent) + '</td>' +
          '<td class="green">' + percent(trade.maxFavorablePercent) + '</td>' +
          '<td class="' + (returnPct >= 0 ? "green" : "red") + '">' + percent(returnPct) + '</td>' +
          '<td class="' + (tradeNet >= 0 ? "green" : "red") + '">' + usd(tradeNet) + '</td></tr>';
      }).join("");
      empty.hidden = data.trades.length !== 0;
      meta.textContent = data.candleCounts.oneMinute.toLocaleString() + " 1m · " +
        data.candleCounts.swingCandles.toLocaleString() + " " + data.swingIntervalMinutes + "m candles · " + localZone +
        " · " + data.ignoredUnconfirmedRetests + " retests without 5m confirmation" +
        (volumeFilterInput.checked
          ? " · " + data.ignoredLowVolumeBreakouts + " BOS rejected by volume"
          : "");
      results.hidden = false;
    }

    quantityInput.addEventListener("input", () => {
      if (latest && Number(quantityInput.value) > 0) render(latest);
    });
    breakevenInput.addEventListener("change", () => {
      if (latest) render(latest);
    });
    volumeFilterInput.addEventListener("change", () => {
      if (latest) render(latest);
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const start = Date.parse(startInput.value + "T00:00:00Z") / 1000;
      const end = (Date.parse(endInput.value + "T00:00:00Z") + DAY) / 1000;
      const quantity = Number(quantityInput.value);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end ||
          end - start > 365 * 24 * 60 * 60 || !Number.isFinite(quantity) || quantity <= 0) {
        status.className = "status error";
        status.textContent = "Enter a valid UTC range up to 365 days and a positive BTC quantity.";
        return;
      }
      runButton.disabled = true;
      results.hidden = true;
      status.className = "status";
      status.textContent = "Loading BTCUSD candles and testing BOS-retest setups…";
      try {
        const response = await fetch("/api/bos-retest?start=" + start + "&end=" + end, {
          headers: { accept: "application/json" }
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "BOS-retest backtest failed.");
        latest = body;
        render(body);
        status.textContent = "Backtest complete · baseline and 1.5× prior 20-candle BOS-volume variant · " +
          "20-candle retest window · no fixed take-profit · " +
          new Date(body.start * 1000).toLocaleDateString() + " to " +
          new Date(body.end * 1000).toLocaleDateString() + " UTC.";
      } catch (error) {
        status.className = "status error";
        status.textContent = error instanceof Error ? error.message : "BOS-retest backtest failed.";
      } finally {
        runButton.disabled = false;
      }
    });
  </script>
</body>
</html>`;
