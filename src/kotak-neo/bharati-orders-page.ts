export function renderBharatiOrdersPage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#10120f">
    <title>Bharati orders · Neo Desk</title>
    <style>
      :root { color-scheme: dark; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #10120f; color: #f3f4ee; --muted: #898e84; --line: #292d26; --green: #c8f169; --panel: #171a16; }
      * { box-sizing: border-box; }
      body { min-width: 320px; min-height: 100vh; margin: 0; background: radial-gradient(ellipse at 18% 0%, rgb(200 241 105 / 8%), transparent 34rem), #10120f; }
      .shell { max-width: 1280px; min-height: 100vh; margin: auto; padding: 28px 5.5vw 32px; }
      header { display: flex; justify-content: space-between; align-items: center; gap: 20px; }
      .brand { display: flex; gap: 12px; align-items: center; color: inherit; text-decoration: none; }
      .brand-mark { display: grid; width: 36px; height: 36px; place-items: center; border-radius: 11px; background: var(--green); color: #141810; font-size: 15px; font-weight: 850; }
      .brand-name { font-size: 14px; font-weight: 700; }
      .brand-caption { margin-top: 2px; color: var(--muted); font-size: 10px; letter-spacing: .13em; text-transform: uppercase; }
      nav { display: flex; gap: 18px; }
      a { color: var(--green); text-decoration: none; font-size: 12px; font-weight: 650; }
      a:hover { text-decoration: underline; }
      main { padding-top: 56px; }
      .heading { display: flex; justify-content: space-between; align-items: end; gap: 24px; margin-bottom: 24px; }
      .eyebrow { margin: 0 0 12px; color: var(--green); font-size: 11px; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; }
      h1 { margin: 0; font-size: clamp(32px, 5vw, 52px); font-weight: 600; letter-spacing: -.06em; }
      .subtitle { margin: 10px 0 0; color: var(--muted); font-size: 13px; }
      .panel { border: 1px solid #30342c; border-radius: 14px; background: linear-gradient(145deg, #1a1d18, #151713 80%); }
      .controls { display: flex; align-items: end; gap: 12px; padding: 18px; }
      .field { flex: 1; min-width: 180px; }
      label { display: block; margin-bottom: 7px; color: #d7dad1; font-size: 11px; font-weight: 600; }
      input { width: 100%; height: 42px; padding: 0 12px; border: 1px solid #34382f; border-radius: 7px; outline: none; background: #11130f; color: #f3f4ee; font: inherit; font-size: 13px; }
      input:focus { border-color: #9cbe57; box-shadow: 0 0 0 3px rgb(200 241 105 / 10%); }
      button { min-height: 42px; padding: 0 17px; border: 0; border-radius: 7px; background: var(--green); color: #171b11; cursor: pointer; font: inherit; font-size: 12px; font-weight: 750; }
      button:disabled { cursor: wait; opacity: .7; }
      .message { min-height: 20px; margin: 0; padding: 0 18px 14px; color: #f3a5a0; font-size: 12px; }
      .message[data-kind="info"] { color: var(--muted); }
      .message[data-kind="success"] { color: var(--green); }
      .table-wrap { margin-top: 18px; overflow: auto; }
      table { width: 100%; min-width: 940px; border-collapse: collapse; text-align: left; }
      th, td { padding: 13px 15px; border-bottom: 1px solid var(--line); font-size: 12px; white-space: nowrap; }
      th { color: #aab09f; font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
      td { color: #e6e9df; }
      tbody tr:last-child td { border-bottom: 0; }
      .empty { padding: 34px 18px; color: var(--muted); font-size: 13px; text-align: center; }
      .status { color: var(--green); }
      .status[data-state="rejected"], .status[data-state="cancelled"] { color: #f3a5a0; }
      @media (max-width: 640px) { .shell { padding: 20px; } main { padding-top: 42px; } .heading { align-items: start; flex-direction: column; } .controls { align-items: stretch; flex-direction: column; } .field { min-width: 0; } }
    </style>
  </head>
  <body>
    <div class="shell">
      <header>
        <a class="brand" href="/bharati" aria-label="Bharati Kotak Neo login">
          <span class="brand-mark" aria-hidden="true">N.</span>
          <span><span class="brand-name">Neo Desk</span><span class="brand-caption">Bharati · Kotak Neo</span></span>
        </a>
        <nav><a href="/bharati">Account login</a><a href="/docs/">API docs</a></nav>
      </header>
      <main>
        <section class="heading">
          <div>
            <p class="eyebrow">Account activity</p>
            <h1>Order history</h1>
            <p class="subtitle">Kotak Neo order book for the connected Bharati account.</p>
          </div>
        </section>
        <section class="panel" aria-label="Load Bharati order history">
          <form id="orders-form" class="controls">
            <div class="field">
              <label for="api-key">App API key</label>
              <input id="api-key" type="password" autocomplete="off" required placeholder="Enter x-api-key">
            </div>
            <button id="load-button" type="submit">Load orders</button>
          </form>
          <p class="message" id="message" role="status" aria-live="polite"></p>
        </section>
        <section class="panel table-wrap" aria-label="Bharati order history">
          <table>
            <thead><tr><th>Order no.</th><th>Time</th><th>Symbol</th><th>Side</th><th>Qty</th><th>Price</th><th>Avg. price</th><th>Type</th><th>Product</th><th>Status</th></tr></thead>
            <tbody id="orders-body"><tr><td class="empty" colspan="10">Enter your app API key to load orders.</td></tr></tbody>
          </table>
        </section>
      </main>
    </div>
    <script>
      const form = document.querySelector("#orders-form");
      const apiKeyInput = document.querySelector("#api-key");
      const loadButton = document.querySelector("#load-button");
      const message = document.querySelector("#message");
      const ordersBody = document.querySelector("#orders-body");
      function showMessage(text, kind = "error") {
        message.textContent = text;
        message.dataset.kind = kind;
      }
      function cell(row, keys) {
        for (const key of keys) {
          const value = row[key];
          if (value !== undefined && value !== null && value !== "") return String(value);
        }
        return "—";
      }
      function displayOrders(payload) {
        const orders = Array.isArray(payload.data) ? payload.data : [];
        ordersBody.replaceChildren();
        if (orders.length === 0) {
          const row = document.createElement("tr");
          const empty = document.createElement("td");
          empty.colSpan = 10;
          empty.className = "empty";
          empty.textContent = "No orders were returned for this session.";
          row.append(empty);
          ordersBody.append(row);
          return;
        }
        for (const order of orders) {
          const values = [
            cell(order, ["nOrdNo", "orderNo"]),
            cell(order, ["ordDtTm", "flDtTm", "orderTime"]),
            cell(order, ["trdSym", "tradingSymbol"]),
            cell(order, ["trnsTp", "transactionType"]),
            cell(order, ["qty", "quantity"]),
            cell(order, ["prc", "price"]),
            cell(order, ["avgPrc", "averagePrice"]),
            cell(order, ["prcTp", "orderType"]),
            cell(order, ["prod", "product"]),
            cell(order, ["ordSt", "stat", "status"]),
          ];
          const row = document.createElement("tr");
          for (let index = 0; index < values.length; index += 1) {
            const td = document.createElement("td");
            td.textContent = values[index];
            if (index === 9) {
              td.className = "status";
              td.dataset.state = values[index].toLowerCase();
            }
            row.append(td);
          }
          ordersBody.append(row);
        }
      }
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!form.reportValidity()) return;
        loadButton.disabled = true;
        loadButton.textContent = "Loading…";
        showMessage("");
        try {
          const response = await fetch("/api/bharati/kotak-neo/orders", {
            headers: { Accept: "application/json", "x-api-key": apiKeyInput.value.trim() },
            cache: "no-store",
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Could not load orders.");
          displayOrders(result);
          showMessage("Order book refreshed.", "success");
        } catch (error) {
          showMessage(error instanceof Error ? error.message : "Could not load orders.");
        } finally {
          loadButton.disabled = false;
          loadButton.textContent = "Refresh orders";
        }
      });
    </script>
  </body>
</html>`;
}
