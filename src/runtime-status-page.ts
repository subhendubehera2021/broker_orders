export const RUNTIME_STATUS_APIS = [
  {
    id: "btc-trades",
    name: "BTC Trades",
    url: "https://btc-trades.ssinvestmentisland.workers.dev/api/runtime/status",
    controlUrl: "https://btc-trades.ssinvestmentisland.workers.dev/api/runtime/control",
  },
  {
    id: "broker-orders",
    name: "Broker Orders",
    url: "https://broker-orders.subhendubehera-tech.workers.dev/api/runtime/status",
    controlUrl: "https://broker-orders.subhendubehera-tech.workers.dev/api/runtime/control",
  },
] as const;

export function renderRuntimeStatusPage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#10120f">
    <title>Runtime status · Neo Desk</title>
    <style>
      :root {
        color-scheme: dark;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        background: #10120f;
        color: #f3f4ee;
        --muted: #898e84;
        --line: #292d26;
        --green: #c8f169;
        --panel: #171a16;
      }
      * { box-sizing: border-box; }
      body {
        min-width: 320px;
        min-height: 100vh;
        margin: 0;
        background: radial-gradient(ellipse at 18% 0%, rgb(200 241 105 / 8%), transparent 34rem), #10120f;
      }
      .shell { max-width: 1180px; min-height: 100vh; margin: auto; padding: 28px 5.5vw 24px; }
      .topbar { display: flex; align-items: center; justify-content: space-between; gap: 20px; }
      .brand { display: inline-flex; gap: 12px; align-items: center; color: inherit; text-decoration: none; }
      .brand-mark { display: grid; width: 36px; height: 36px; place-items: center; border-radius: 11px; background: var(--green); color: #141810; font-size: 15px; font-weight: 850; }
      .brand-name { font-size: 14px; font-weight: 700; }
      .brand-caption { margin-top: 2px; color: var(--muted); font-size: 10px; letter-spacing: .13em; text-transform: uppercase; }
      .top-actions { display: flex; align-items: center; gap: 12px; }
      .updated { color: var(--muted); font-size: 11px; }
      button { min-height: 36px; padding: 0 12px; border: 1px solid #383d33; border-radius: 8px; background: #22261f; color: #e5e9dd; cursor: pointer; font: inherit; font-size: 11px; }
      button:hover { border-color: #788d4c; }
      button:focus-visible, a:focus-visible { outline: 3px solid rgb(200 241 105 / 45%); outline-offset: 3px; }
      main { padding: clamp(58px, 10vh, 105px) 7% 50px; }
      .eyebrow { margin: 0 0 16px; color: var(--green); font-size: 11px; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; }
      h1 { margin: 0; font-size: clamp(36px, 6vw, 58px); font-weight: 580; letter-spacing: -.06em; }
      .intro { max-width: 530px; margin: 14px 0 0; color: #969b91; font-size: 13px; line-height: 1.8; }
      .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); gap: 16px; margin-top: 36px; }
      .card { min-width: 0; padding: 24px; border: 1px solid #30342c; border-radius: 15px; background: linear-gradient(145deg, #1a1d18, #151713 80%); }
      .card-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
      h2 { margin: 0; font-size: 19px; font-weight: 620; letter-spacing: -.035em; }
      .endpoint { overflow-wrap: anywhere; margin: 9px 0 0; color: #777d72; font: 10px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; }
      .availability { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 7px; padding: 7px 9px; border: 1px solid #383d33; border-radius: 999px; color: #afb59f; font-size: 10px; }
      .availability::before { width: 7px; height: 7px; border-radius: 50%; background: #70756b; content: ""; }
      .availability[data-state="available"] { border-color: #465333; color: var(--green); }
      .availability[data-state="available"]::before { background: var(--green); box-shadow: 0 0 10px rgb(200 241 105 / 45%); }
      .availability[data-state="error"] { border-color: #583b37; color: #f3a5a0; }
      .availability[data-state="error"]::before { background: #f07e73; }
      .error[data-kind="info"] { color: #a9aea3; }
      .controls { display: flex; gap: 9px; margin-top: 15px; }
      .controls button:disabled { cursor: not-allowed; opacity: .48; }
      .controls .enable { border-color: #465333; color: var(--green); }
      .controls .disable { border-color: #583b37; color: #f3a5a0; }
      .metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 24px; }
      .metric { min-width: 0; padding: 13px; border: 1px solid #292d26; border-radius: 9px; background: #121410; }
      .metric-label { display: block; color: #858b7f; font-size: 10px; }
      .metric-value { display: block; overflow: hidden; margin-top: 7px; color: #e8ebdf; font-size: 13px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
      .metric-value[data-tone="good"] { color: var(--green); }
      .metric-value[data-tone="bad"] { color: #f3a5a0; }
      .error { min-height: 20px; margin: 16px 0 0; color: #f3a5a0; font-size: 11px; line-height: 1.6; }
      .footer { margin-top: 32px; color: #63685e; font-size: 10px; }
      .footer a { color: #aab19f; text-decoration: none; }
      .footer a:hover { color: var(--green); }
      @media (max-width: 560px) {
        .shell { padding: 18px 20px; }
        main { padding: 62px 0 40px; }
        .card { padding: 19px; }
        .top-actions { align-items: flex-end; flex-direction: column-reverse; gap: 7px; }
        .updated { font-size: 9px; }
      }
      @media (prefers-reduced-motion: reduce) { *, *::before, *::after { scroll-behavior: auto !important; transition-duration: .01ms !important; } }
    </style>
  </head>
  <body>
    <div class="shell">
      <header class="topbar">
        <a class="brand" href="/" aria-label="Neo Desk home">
          <span class="brand-mark" aria-hidden="true">N.</span>
          <span><span class="brand-name">Neo Desk</span><span class="brand-caption">Trading API</span></span>
        </a>
        <div class="top-actions">
          <span class="updated" id="updated" aria-live="polite">Loading status…</span>
          <button id="refresh" type="button">Refresh</button>
        </div>
      </header>
      <main>
        <p class="eyebrow">Service monitoring</p>
        <h1>Runtime status</h1>
        <p class="intro">Durable Object and feed status is loaded through this app. Control requests go directly from your browser to each worker and require cross-origin workers to allow this page’s origin and session credentials via CORS. Use Refresh when you need an update.</p>
        <section class="cards" id="statuses" aria-label="Runtime status by service" aria-live="polite"></section>
        <p class="footer"><a href="/">Back to sign in</a></p>
      </main>
    </div>
    <script>
      const cards = document.querySelector("#statuses");
      const updated = document.querySelector("#updated");
      const refreshButton = document.querySelector("#refresh");
      const services = ${JSON.stringify(RUNTIME_STATUS_APIS)};
      const metrics = [
        ["enabled", "Enabled"],
        ["feed", "Feed"],
        ["orderUpdates", "Order updates"],
        ["ltp", "LTP"],
      ];

      function addText(parent, tag, className, value) {
        const element = document.createElement(tag);
        element.className = className;
        element.textContent = value;
        parent.append(element);
        return element;
      }

      function valueText(key, value) {
        if (value === null || value === undefined || value === "") return "—";
        if (key === "enabled") return value === true ? "Enabled" : value === false ? "Disabled" : String(value);
        if (key === "ltp" && typeof value === "number") {
          return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
        }
        return String(value);
      }

      function renderStatus(service) {
        const card = document.createElement("article");
        card.className = "card";
        const header = document.createElement("div");
        header.className = "card-header";
        const heading = document.createElement("div");
        addText(heading, "h2", "", service.name);
        addText(heading, "p", "endpoint", service.url);
        header.append(heading);
        const badge = addText(header, "span", "availability", service.available ? "Responding" : "Unavailable");
        badge.dataset.state = service.available ? "available" : "error";
        card.append(header);

        const values = service.status && typeof service.status === "object" ? service.status : {};
        card.dataset.enabled = typeof values.enabled === "boolean" ? String(values.enabled) : "";
        const metricGrid = document.createElement("div");
        metricGrid.className = "metrics";
        for (const [key, label] of metrics) {
          const metric = document.createElement("div");
          metric.className = "metric";
          addText(metric, "span", "metric-label", label);
          const display = addText(metric, "span", "metric-value", service.available ? valueText(key, values[key]) : "—");
          if (key === "enabled" || key === "feed" || key === "orderUpdates") {
            const value = values[key];
            display.dataset.tone = value === true || value === "connected" ? "good" :
              value === false || value === "off" ? "bad" : "";
          }
          metricGrid.append(metric);
        }
        card.append(metricGrid);
        const controls = document.createElement("div");
        controls.className = "controls";
        for (const [enabled, label, className] of [
          [true, "Enable", "enable"],
          [false, "Disable", "disable"],
        ]) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = className;
          button.textContent = label;
          button.dataset.targetEnabled = String(enabled);
          button.disabled = values.enabled === enabled;
          button.addEventListener("click", () => controlService(service, enabled, card));
          controls.append(button);
        }
        card.append(controls);
        addText(card, "p", "error", service.error || "");
        return card;
      }

      async function controlService(service, enabled, card) {
        const action = enabled ? "Enable" : "Disable";
        if (!window.confirm(action + " " + service.name + "? This changes its runtime state.")) return;

        const buttons = card.querySelectorAll(".controls button");
        buttons.forEach((button) => { button.disabled = true; });
        const errorMessage = card.querySelector(".error");
        errorMessage.textContent = action + " request in progress…";
        errorMessage.dataset.kind = "info";
        try {
          const response = await fetch(service.controlUrl, {
            method: "POST",
            mode: "cors",
            credentials: "include",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ enabled }),
          });
          if (!response.ok) {
            throw new Error(await responseError(response, service.name, "Control"));
          }
          await response.json();
          await loadStatuses();
        } catch (error) {
          const message = requestError(error, "Control");
          console.error("Runtime control request failed", { service: service.id, error: message });
          errorMessage.textContent = message;
          errorMessage.dataset.kind = "error";
        } finally {
          updateControlButtons(card);
        }
      }

      function updateControlButtons(container) {
        container.querySelectorAll(".controls button").forEach((button) => {
          const card = button.closest(".card");
          button.disabled = button.dataset.targetEnabled === card.dataset.enabled;
        });
      }

      async function responseError(response, serviceName, action) {
        let detail = response.statusText || "Request rejected";
        try {
          const result = await response.json();
          if (typeof result.error === "string" && result.error.trim()) detail = result.error.trim();
          else if (typeof result.message === "string" && result.message.trim()) detail = result.message.trim();
        } catch {}
        return serviceName + " " + action + " failed (HTTP " + response.status + "): " + detail;
      }

      function requestError(error, action) {
        if (error instanceof TypeError) {
          return action + " request failed. Check that the worker allows this page's origin via CORS.";
        }
        return error instanceof Error ? error.message : action + " request failed";
      }

      async function loadStatuses() {
        refreshButton.disabled = true;
        updated.textContent = "Refreshing…";
        try {
          const response = await fetch("/api/runtime/statuses", {
            headers: { Accept: "application/json" },
            cache: "no-store",
          });
          if (!response.ok) throw new Error("Status service returned HTTP " + response.status);
          const result = await response.json();
          if (!Array.isArray(result.statuses)) throw new Error("Invalid status response");
          cards.replaceChildren(...result.statuses.map(renderStatus));
          updated.textContent = "Updated " + new Intl.DateTimeFormat("en", {
            hour: "2-digit", minute: "2-digit", second: "2-digit",
          }).format(new Date());
        } catch (error) {
          const message = error instanceof Error ? error.message : "Could not load statuses";
          console.error("Runtime status request failed", { error: message });
          updated.textContent = message;
          if (cards.childElementCount === 0) {
            addText(cards, "p", "error", "Could not load runtime status. Use Refresh to try again.");
          }
        } finally {
          refreshButton.disabled = false;
        }
      }

      refreshButton.addEventListener("click", loadStatuses);
      loadStatuses();
    </script>
  </body>
</html>`;
}
