export interface FyersPageOptions {
  apiBasePath?: string;
  pagePath?: string;
  heading?: string;
  description?: string;
}

export function renderFyersPage({
  apiBasePath = "/api/fyers/auth",
  pagePath = "/fyers",
  heading = "Fyers login",
  description = "Connect your Fyers account. Your app secret remains on the server; the access token is shown only in this browser session.",
}: FyersPageOptions = {}): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="referrer" content="no-referrer">
    <title>Fyers login · Broker Orders</title>
    <style>
      :root { color-scheme: dark; font-family: system-ui, sans-serif; background: #10120f; color: #f3f4ee; }
      * { box-sizing: border-box; }
      body { display: grid; min-height: 100vh; margin: 0; padding: 24px; place-items: center; }
      main { width: min(100%, 520px); padding: 32px; border: 1px solid #30342c; border-radius: 16px; background: #171a16; }
      h1 { margin: 0; font-size: 28px; }
      p { color: #a9aea3; line-height: 1.6; }
      button { min-height: 44px; padding: 0 16px; border: 0; border-radius: 8px; background: #c8f169; color: #171b11; cursor: pointer; font: inherit; font-weight: 700; }
      button:disabled { cursor: wait; opacity: .7; }
      label { display: block; margin: 24px 0 8px; font-size: 13px; font-weight: 650; }
      textarea { width: 100%; min-height: 120px; padding: 12px; border: 1px solid #34382f; border-radius: 8px; background: #11130f; color: #f3f4ee; font: 12px ui-monospace, monospace; overflow-wrap: anywhere; }
      #message { min-height: 24px; font-size: 13px; }
      #message[data-kind="error"] { color: #f3a5a0; }
      .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
      .secondary { border: 1px solid #383d33; background: #22261f; color: #e5e9dd; }
      a { display: inline-block; margin-top: 24px; color: #c8f169; }
      [hidden] { display: none !important; }
    </style>
  </head>
  <body>
    <main>
      <h1>${escapeHtml(heading)}</h1>
      <p>${escapeHtml(description)}</p>
      <p id="message" role="status" aria-live="polite"></p>
      <button id="login" type="button">Continue to Fyers</button>
      <section id="token-panel" hidden>
        <label for="access-token">Fyers access token</label>
        <textarea id="access-token" readonly spellcheck="false" aria-label="Fyers access token"></textarea>
        <div class="actions">
          <button id="copy" type="button">Copy token</button>
          <button id="logout" class="secondary" type="button">Clear this browser session</button>
        </div>
      </section>
      <a href="/">Back to Broker Orders</a>
    </main>
    <script>
      const message = document.querySelector("#message");
      const loginButton = document.querySelector("#login");
      const tokenPanel = document.querySelector("#token-panel");
      const tokenField = document.querySelector("#access-token");

      function showMessage(text, kind = "info") {
        message.textContent = text;
        message.dataset.kind = kind;
      }

      async function refreshSession() {
        try {
          const response = await fetch("${apiBasePath}/session", { headers: { Accept: "application/json" } });
          if (!response.ok) throw new Error("Could not check the Fyers session.");
          const result = await response.json();
          tokenPanel.hidden = result.authenticated !== true;
          loginButton.hidden = result.authenticated === true;
          tokenField.value = result.authenticated === true ? result.accessToken : "";
        } catch (error) {
          showMessage(error instanceof Error ? error.message : "Could not check the Fyers session.", "error");
        }
      }

      loginButton.addEventListener("click", async () => {
        loginButton.disabled = true;
        showMessage("Starting secure Fyers login…");
        try {
          const response = await fetch("${apiBasePath}/login", { headers: { Accept: "application/json" } });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Could not start Fyers login.");
          window.location.assign(result.loginUrl);
        } catch (error) {
          showMessage(error instanceof Error ? error.message : "Could not start Fyers login.", "error");
          loginButton.disabled = false;
        }
      });

      document.querySelector("#copy").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(tokenField.value);
          showMessage("Access token copied.");
        } catch {
          showMessage("Copy failed. Select and copy the token manually.", "error");
        }
      });

      document.querySelector("#logout").addEventListener("click", async () => {
        try {
          const response = await fetch("${apiBasePath}/logout", { method: "POST" });
          if (!response.ok) throw new Error("Could not clear this browser session.");
          await refreshSession();
          showMessage("Fyers token cleared from this browser session.");
        } catch (error) {
          showMessage(error instanceof Error ? error.message : "Could not clear this browser session.", "error");
        }
      });

      const query = new URLSearchParams(window.location.search);
      if (query.get("login") === "success") showMessage("Fyers login completed.");
      if (query.get("login") === "failed") showMessage("Fyers login failed. Please try again.", "error");
      if (window.location.search) window.history.replaceState(null, "", "${pagePath}");
      refreshSession();
    </script>
  </body>
</html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}
