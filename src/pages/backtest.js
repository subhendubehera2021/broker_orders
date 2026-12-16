export const BACKTEST_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0b1020">
  <title>BTC Liquidity Breakout Backtest</title>
  <style>
    :root {
      color-scheme: dark;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #0b1020;
      color: #e7ebf3;
      font-synthesis: none;
    }
    * { box-sizing: border-box; }
    body { margin: 0; min-width: 320px; background: radial-gradient(ellipse at 75% -20%, #1b2b4a 0, transparent 48%), #0b1020; }
    main { width: min(1120px, calc(100% - 32px)); margin: 0 auto; padding: 48px 0 64px; }
    .eyebrow { color: #8ea6ce; font-size: 12px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }
    h1 { margin: 10px 0 8px; font-size: clamp(30px, 5vw, 46px); letter-spacing: -.04em; }
    .intro { max-width: 720px; margin: 0; color: #9daac0; line-height: 1.65; }
    .panel { margin-top: 28px; padding: 22px; border: 1px solid #27334a; border-radius: 16px; background: rgba(17, 25, 43, .88); }
    .panel h2 { margin: 0 0 16px; font-size: 17px; }
    .controls { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr 1fr 1fr auto; gap: 14px; align-items: end; }
    label { display: grid; gap: 8px; color: #9daac0; font-size: 13px; }
    input, select, button { min-height: 44px; border: 1px solid #35445f; border-radius: 9px; font: inherit; }
    input { padding: 0 12px; background: #0d1424; color: #e7ebf3; color-scheme: dark; }
    select { padding: 0 12px; background: #0d1424; color: #e7ebf3; }
    button { padding: 0 20px; border: 0; background: #87a9ff; color: #0c1425; cursor: pointer; font-weight: 750; }
    button:hover { background: #a4bcff; }
    button:disabled { cursor: wait; opacity: .65; }
    .rules { margin: 16px 0 0; color: #8190a8; font-size: 12px; line-height: 1.65; }
    .status { min-height: 24px; margin: 16px 0 0; color: #9daac0; font-size: 13px; }
    .status.error { color: #ff9a9a; }
    .summary-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-top: 18px; }
    .strategy-card { padding: 18px; border: 1px solid #27334a; border-radius: 14px; background: #11192b; }
    .strategy-card h3 { margin: 0 0 16px; font-size: 14px; font-weight: 700; }
    .metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
    .metric small { display: block; margin-bottom: 5px; color: #8190a8; font-size: 11px; }
    .metric strong { font-size: 17px; font-variant-numeric: tabular-nums; }
    .profit-summary { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .profit-summary small, .profit-summary span { display: block; color: #8190a8; font-size: 12px; }
    .profit-summary strong { display: block; margin-top: 5px; font-size: 30px; font-variant-numeric: tabular-nums; }
    .toggle { display: flex; align-items: center; gap: 10px; margin-top: 16px; color: #d7dfef; cursor: pointer; font-size: 13px; }
    .toggle input { width: 18px; min-height: 18px; height: 18px; margin: 0; accent-color: #87a9ff; }
    .section-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 14px; }
    .section-heading h2 { margin: 0; }
    .section-heading span { color: #8190a8; font-size: 12px; }
    .table-wrap { overflow-x: auto; border: 1px solid #27334a; border-radius: 11px; }
    table { width: 100%; border-collapse: collapse; min-width: 880px; font-size: 12px; font-variant-numeric: tabular-nums; }
    th, td { padding: 11px 12px; border-bottom: 1px solid #222d42; text-align: left; white-space: nowrap; }
    th { color: #8190a8; background: #11192b; font-size: 11px; font-weight: 650; }
    tr:last-child td { border-bottom: 0; }
    .long { color: #4bd4a3; }
    .short { color: #ff8791; }
    .target { color: #4bd4a3; }
    .stop { color: #ff8791; }
    .breakeven { color: #f2c56b; }
    .open { color: #f2c56b; }
    .empty { padding: 28px; color: #8190a8; text-align: center; }
    footer { margin-top: 18px; color: #718099; font-size: 11px; line-height: 1.6; }
    @media (max-width: 700px) {
      main { padding-top: 30px; }
      .controls { grid-template-columns: 1fr 1fr; }
      .controls button { grid-column: 1 / -1; }
      .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .summary-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <main>
    <div class="eyebrow">BTCUSD · Delta Exchange · Historical simulation</div>
    <h1>Liquidity breakout lab</h1>
    <p class="intro">Backtest confirmed 5- or 15-minute liquidity swings against 1-minute BTCUSD candles. Choose the swing interval and pivot length, then compare long and short breakouts over a selected UTC date range.</p>
    <p><a href="/sweep-reversal">Liquidity sweep reversal setup →</a> · <a href="/bos-retest">Break-of-structure retest setup →</a></p>

    <section class="panel" aria-labelledby="setup-heading">
      <h2 id="setup-heading">Backtest range</h2>
      <form id="backtest-form" class="controls">
        <label>From (UTC, inclusive)<input id="start-date" type="date" required></label>
        <label>Through (UTC, inclusive)<input id="end-date" type="date" required></label>
        <label>Swing interval<select id="swing-interval" required><option value="15" selected>15 minutes</option><option value="5">5 minutes</option></select></label>
        <label>Pivot length (swing candles)<input id="pivot-length" type="number" min="1" max="50" step="1" value="14" required></label>
        <label>Strategy<select id="strategy-select" required><option value="selected" selected>Selected interval · 0.40% target</option><option value="risk-reward">Fixed 15m/14 · 1:5 target</option></select></label>
        <label>Quantity (BTC)<input id="quantity" type="number" min="0.001" step="0.001" value="0.118" required></label>
        <button id="run-button" type="submit">Run backtest</button>
      </form>
      <p class="rules">Only the latest confirmed swing high and latest confirmed swing low are valid; when a newer swing of the same side becomes available, its previous level is invalidated. Taker fee: 0.05% on buys only. Net profit includes the buy fee and 4-point adverse slippage on every fill. Change BTC quantity to recalculate P&amp;L without reloading candles. The selected strategy enters at the first 1-minute crossing of a confirmed swing high/low from the selected 5- or 15-minute interval; its breakout 1m candle low/high sets the stop and target is +0.40%. An additional fixed 15m/14 strategy enters at the same 1m crossing, uses the breakout 15m candle low/high as its stop, and targets 5× initial risk. Its 15m candle provides the stop level; after that candle closes, stop and target touches are evaluated on each 1-minute candle. The breakeven checkbox applies to both strategies. Entry-candle stop checks are skipped where OHLC data cannot establish event ordering; when a candle hits both stop and target, the stop is counted first.</p>
      <label class="toggle"><input id="breakeven-toggle" type="checkbox"> Show 1R breakeven variant for both strategies (move stop to entry)</label>
      <p id="status" class="status" role="status" aria-live="polite">Choose a date range and run the backtest. Maximum range: 365 days.</p>
    </section>

    <section id="results" hidden>
      <div id="combined-profit" class="panel profit-summary"></div>
      <div id="strategy-summaries" class="summary-grid"></div>
      <section class="panel">
        <div class="section-heading">
          <h2>Trade results</h2>
          <span id="result-meta"></span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Strategy</th><th>Entry time (local)</th><th>Entry trigger</th><th>Entry fill</th><th>Initial stop</th><th>Active stop</th><th>Target</th><th>Exit / mark</th><th>Outcome</th><th title="Distance from entry fill to initial stop, before exit slippage and fees">Initial SL %</th><th>Max favorable before stop</th><th title="Distance from entry fill to target, before fees">Target %</th><th>Return</th><th>Net P&amp;L (USD)</th></tr></thead>
            <tbody id="trade-rows"></tbody>
          </table>
          <div id="empty-results" class="empty" hidden>No confirmed breakouts were found in this range.</div>
        </div>
      </section>
    </section>

    <footer>Uses the supplied Liquidity Swings indicator (CC BY-NC-SA 4.0). Results use OHLCV candles and include 4 price points of adverse slippage on each fill and a 0.05% fee on buys only. Funding and capital sizing are excluded. Sum of trade returns is not a compounded portfolio return.</footer>
  </main>
  <script>
    const DAY = 24 * 60 * 60 * 1000;
    const today = new Date();
    const utcDate = (date) => date.toISOString().slice(0, 10);
    const startDate = document.querySelector("#start-date");
    const endDate = document.querySelector("#end-date");
    const swingIntervalInput = document.querySelector("#swing-interval");
    const pivotLengthInput = document.querySelector("#pivot-length");
    const strategySelect = document.querySelector("#strategy-select");
    const quantityInput = document.querySelector("#quantity");
    const breakevenToggle = document.querySelector("#breakeven-toggle");
    const form = document.querySelector("#backtest-form");
    const button = document.querySelector("#run-button");
    const status = document.querySelector("#status");
    const results = document.querySelector("#results");
    const summaries = document.querySelector("#strategy-summaries");
    const tradeRows = document.querySelector("#trade-rows");
    const emptyResults = document.querySelector("#empty-results");
    const resultMeta = document.querySelector("#result-meta");
    const combinedProfit = document.querySelector("#combined-profit");
    const localTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
    let latestBacktest = null;
    endDate.value = utcDate(today);
    startDate.value = utcDate(new Date(today.getTime() - 6 * DAY));
    startDate.max = endDate.value;
    endDate.max = endDate.value;

    const price = (value) => Number(value).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    const percent = (value) => (value > 0 ? "+" : "") + Number(value).toFixed(2) + "%";
    const usd = (value) => new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value);
    const time = (seconds) => new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).format(new Date(seconds * 1000));
    const utcTime = (seconds) => new Date(seconds * 1000).toISOString().replace("T", " ").slice(0, 16);
    const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);

    function renderSummary(strategy, trades, quantity) {
      const sideClass = strategy.strategy.startsWith("long_") ? "long" : "short";
      const netProfit = trades
        .filter((trade) => trade.strategy === strategy.strategy)
        .reduce((total, trade) => total + trade.netProfitPerBtc * quantity, 0);
      return '<article class="strategy-card"><h3 class="' + sideClass + '">' + escapeHtml(strategy.strategy) + '</h3>' +
        '<div class="metrics">' +
        '<div class="metric"><small>Trades</small><strong>' + strategy.totalTrades + '</strong></div>' +
        '<div class="metric"><small>Targets</small><strong>' + strategy.targetHits + '</strong></div>' +
        '<div class="metric"><small>Stops</small><strong>' + strategy.stopHits + '</strong></div>' +
        '<div class="metric"><small>Breakeven exits</small><strong>' + strategy.breakevenExits + '</strong></div>' +
        '<div class="metric"><small>Target rate</small><strong>' + strategy.targetHitRatePercent.toFixed(1) + '%</strong></div>' +
        '<div class="metric"><small>Open</small><strong>' + strategy.openTrades + '</strong></div>' +
        '<div class="metric"><small>Sum of returns</small><strong>' + percent(strategy.sumOfTradeReturnsPercent) + '</strong></div>' +
        '<div class="metric"><small>Net P&amp;L</small><strong class="' + (netProfit >= 0 ? "long" : "short") + '">' + usd(netProfit) + '</strong></div>' +
        '</div></article>';
    }

    function renderTrade(trade, quantity) {
      const exit = trade.status === "open"
        ? price(trade.markPrice) + " (mark)"
        : price(trade.exitPrice);
      const result = trade.exitReason === "breakeven" ? "BREAKEVEN" :
        trade.status === "target" ? "TARGET" : trade.status === "stop" ? "STOP" : "OPEN";
      const outcomeClass = trade.exitReason === "breakeven" ? "breakeven" : trade.status;
      const returnValue = trade.status === "open" ? trade.unrealizedReturnPercent : trade.returnPercent;
      const netProfit = trade.netProfitPerBtc * quantity;
      return '<tr><td class="' + (trade.side === "long" ? "long" : "short") + '">' + escapeHtml(trade.strategy) + '</td>' +
        '<td>' + time(trade.entryTime) + '</td><td>' + price(trade.entryTriggerPrice) + '</td><td>' + price(trade.entryPrice) + '</td>' +
        '<td>' + price(trade.stopPrice) + '</td><td>' +
        (trade.stopActive ? price(trade.currentStopPrice) : "Pending 15m close") + '</td>' +
        '<td>' + price(trade.targetPrice) + '</td>' +
        '<td>' + exit + '</td><td class="' + outcomeClass + '">' + result + '</td>' +
        '<td>' + percent(-trade.initialStopLossPercent) + '</td>' +
        '<td class="long">' + percent(trade.maxFavorablePercent) + '</td>' +
        '<td>' + percent(trade.targetPercentFromEntry) + '</td>' +
        '<td class="' + (returnValue >= 0 ? "long" : "short") + '">' + percent(returnValue) + '</td>' +
        '<td class="' + (netProfit >= 0 ? "long" : "short") + '">' + usd(netProfit) + '</td></tr>';
    }

    function renderResults(body) {
      const isRiskReward = strategySelect.value === "risk-reward";
      const strategyResults = isRiskReward
        ? body.riskRewardStrategy
        : body;
      const selectedResults = breakevenToggle.checked
        ? isRiskReward
          ? strategyResults.breakevenVariant
          : body.breakevenVariant
        : strategyResults;
      const quantity = Number(quantityInput.value);
      const totalNetProfit = selectedResults.trades.reduce(
        (total, trade) => total + trade.netProfitPerBtc * quantity,
        0,
      );
      combinedProfit.innerHTML =
        '<div><small>Selected strategy net P&amp;L (realized + open marked)</small><strong class="' +
        (totalNetProfit >= 0 ? "long" : "short") + '">' + usd(totalNetProfit) +
        '</strong><span>For ' + quantity.toFixed(3) + ' BTC · includes ' +
        selectedResults.feePercent + '% buy-side fee · ' +
        (selectedResults.breakevenAt1R ? '1R breakeven on' : 'breakeven off') +
        '</span></div>';
      summaries.innerHTML = selectedResults.strategies
        .map((strategy) => renderSummary(strategy, selectedResults.trades, quantity))
        .join("");
      const orderedTrades = [...selectedResults.trades].reverse();
      tradeRows.innerHTML = orderedTrades
        .map((trade) => renderTrade(trade, quantity))
        .join("");
      emptyResults.hidden = selectedResults.trades.length !== 0;
      resultMeta.textContent = selectedResults.candleCounts.oneMinute.toLocaleString() +
        " 1m candles · " + selectedResults.candleCounts.swingCandles.toLocaleString() +
        " " + selectedResults.swingIntervalMinutes + "m swing candles · " +
        selectedResults.ignoredInvalidStops + " invalid stops skipped · Trade times: " +
        localTimeZone;
      results.hidden = false;
    }

    quantityInput.addEventListener("input", () => {
      const quantity = Number(quantityInput.value);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        status.className = "status error";
        status.textContent = "Enter a positive BTC quantity to calculate profit.";
        return;
      }
      if (![5, 15].includes(swingIntervalMinutes)) {
        status.className = "status error";
        status.textContent = "Swing interval must be 5 or 15 minutes.";
        return;
      }
      if (latestBacktest) {
        renderResults(latestBacktest);
        status.className = "status";
        status.textContent = "Profit recalculated for " + quantity.toFixed(3) + " BTC.";
      }
    });

    breakevenToggle.addEventListener("change", () => {
      if (latestBacktest) {
        renderResults(latestBacktest);
        status.className = "status";
        status.textContent = breakevenToggle.checked
          ? "Showing the 1R breakeven variant."
          : "Showing results without breakeven.";
      }
    });

    strategySelect.addEventListener("change", () => {
      if (latestBacktest) {
        renderResults(latestBacktest);
        status.className = "status";
        status.textContent = "Showing " +
          (strategySelect.value === "risk-reward"
            ? "the fixed 15m/14 1:5 strategy."
            : "the selected interval/pivot strategy.");
      }
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const quantity = Number(quantityInput.value);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        status.className = "status error";
        status.textContent = "Enter a positive BTC quantity.";
        return;
      }
      const start = Date.parse(startDate.value + "T00:00:00Z") / 1000;
      const end = (Date.parse(endDate.value + "T00:00:00Z") + DAY) / 1000;
      const pivotLookback = Number(pivotLengthInput.value);
      const swingIntervalMinutes = Number(swingIntervalInput.value);
      if (!Number.isInteger(pivotLookback) || pivotLookback < 1 || pivotLookback > 50) {
        status.className = "status error";
        status.textContent = "Pivot length must be an integer from 1 to 50.";
        return;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
        status.className = "status error";
        status.textContent = "Choose a valid date range.";
        return;
      }
      if (end - start > 365 * 24 * 60 * 60) {
        status.className = "status error";
        status.textContent = "The maximum range is 365 days.";
        return;
      }

      button.disabled = true;
      results.hidden = true;
      status.className = "status";
      status.textContent = "Loading BTCUSD candles from Delta Exchange and calculating signals…";
      try {
        const response = await fetch(
          "/api/backtest?start=" + start + "&end=" + end +
            "&pivot=" + pivotLookback + "&interval=" + swingIntervalMinutes,
          {
          headers: { accept: "application/json" }
          },
        );
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Backtest request failed.");
        latestBacktest = body;
        renderResults(body);
        status.textContent = "Backtest complete · " + body.swingIntervalMinutes +
          "m pivot " + body.pivotLookback + " · " +
          utcTime(body.start) + " to " + utcTime(body.end) + " UTC.";
      } catch (error) {
        status.className = "status error";
        status.textContent = error instanceof Error ? error.message : "Backtest request failed.";
      } finally {
        button.disabled = false;
      }
    });
  </script>
</body>
</html>`;
