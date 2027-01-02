export function renderFyersPage(): string {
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
      main { width: min(100%, 560px); padding: 32px; border: 1px solid #30342c; border-radius: 16px; background: #171a16; }
      h1 { margin: 0; font-size: 28px; }
      p { color: #a9aea3; line-height: 1.6; }
      label { display: block; margin: 18px 0 7px; font-size: 13px; font-weight: 650; }
      input, select, textarea { width: 100%; padding: 11px; border: 1px solid #34382f; border-radius: 8px; background: #11130f; color: #f3f4ee; font: inherit; }
      textarea { min-height: 110px; font: 12px ui-monospace, monospace; overflow-wrap: anywhere; }
      button { min-height: 42px; padding: 0 15px; border: 0; border-radius: 8px; background: #c8f169; color: #171b11; cursor: pointer; font: inherit; font-weight: 700; }
      button:disabled { cursor: wait; opacity: .7; }
      .secondary { border: 1px solid #383d33; background: #22261f; color: #e5e9dd; }
      .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
      #message { min-height: 24px; margin-bottom: 0; font-size: 13px; }
      #message[data-kind="error"] { color: #f3a5a0; }
      #message[data-kind="success"] { color: #c8f169; }
      section { margin-top: 26px; padding-top: 20px; border-top: 1px solid #30342c; }
      [hidden] { display: none !important; }
      a { color: #c8f169; }
    </style>
  </head>
  <body>
    <main>
      <h1>Fyers login</h1>
      <p>Use this shared login for Fyers, TV Historical Data, or PFyers. Register this exact callback URL in the selected Fyers app: <code>https://trade.brinto.in/api/fyers/auth/callback</code>.</p>
      <p id="message" role="status" aria-live="polite"></p>

      <form id="login-form">
        <label for="app-id">Fyers App ID</label>
        <input id="app-id" name="appId" required maxlength="256" autocomplete="off">
        <label for="secret-key">Fyers App Secret</label>
        <input id="secret-key" name="secretKey" type="password" required maxlength="512" autocomplete="new-password">
        <label for="api-key">This service's API key</label>
        <input id="api-key" name="apiKey" type="password" required autocomplete="off">
        <label for="redirect-uri">Redirect URI</label>
        <input id="redirect-uri" name="redirectUri" readonly value="https://trade.brinto.in/api/fyers/auth/callback">
        <label for="token-request-field">Fyers token request field</label>
        <select id="token-request-field" name="tokenRequestField">
          <option value="appIdHash">appIdHash (standard Fyers / TV Historical Data)</option>
          <option value="APP_ID">APP_ID (PFyers)</option>
        </select>
        <div class="actions">
          <button id="login-button" type="submit">Continue to Fyers</button>
        </div>
      </form>

      <section>
        <label for="session-app-id">App ID for session details</label>
        <input id="session-app-id" autocomplete="off">
        <div class="actions">
          <button id="session-button" type="button">Get session details</button>
          <button id="logout-button" class="secondary" type="button">Clear session</button>
        </div>
        <div id="session-panel" hidden>
          <label for="access-token">Fyers access token</label>
          <textarea id="access-token" readonly spellcheck="false"></textarea>
        </div>
      </section>

      <p><a href="/docs/">Open API documentation (Swagger)</a></p>
    </main>
    <script>
      const message = document.querySelector("#message");
      const form = document.querySelector("#login-form");
      const loginButton = document.querySelector("#login-button");
      const appId = document.querySelector("#app-id");
      const apiKey = document.querySelector("#api-key");
      const secretKey = document.querySelector("#secret-key");
      const sessionAppId = document.querySelector("#session-app-id");
      const sessionPanel = document.querySelector("#session-panel");
      const accessToken = document.querySelector("#access-token");

      function showMessage(text, kind = "info") {
        message.textContent = text;
        message.dataset.kind = kind;
      }

      async function readResponse(response) {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Fyers request failed.");
        return result;
      }

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        loginButton.disabled = true;
        showMessage("Starting Fyers login…");
        try {
          const response = await fetch("/api/fyers/auth/login", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": apiKey.value,
            },
            body: JSON.stringify({
              appId: appId.value,
              secretKey: secretKey.value,
              redirectUri: document.querySelector("#redirect-uri").value,
              tokenRequestField: document.querySelector("#token-request-field").value,
            }),
          });
          const result = await readResponse(response);
          sessionAppId.value = result.appId;
          secretKey.value = "";
          window.location.assign(result.loginUrl);
        } catch (error) {
          secretKey.value = "";
          showMessage(error instanceof Error ? error.message : "Could not start Fyers login.", "error");
          loginButton.disabled = false;
        }
      });

      document.querySelector("#session-button").addEventListener("click", async () => {
        try {
          const url = "/api/fyers/auth/session-details?appId=" + encodeURIComponent(sessionAppId.value);
          const response = await fetch(url, { headers: { "x-api-key": apiKey.value } });
          const result = await readResponse(response);
          appId.value = result.appId;
          accessToken.value = result.accessToken;
          sessionPanel.hidden = false;
          showMessage("Active Fyers session retrieved.", "success");
        } catch (error) {
          sessionPanel.hidden = true;
          showMessage(error instanceof Error ? error.message : "Could not retrieve Fyers session.", "error");
        }
      });

      document.querySelector("#logout-button").addEventListener("click", async () => {
        try {
          const response = await fetch("/api/fyers/auth/logout", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": apiKey.value,
            },
            body: JSON.stringify({ appId: sessionAppId.value }),
          });
          await readResponse(response);
          accessToken.value = "";
          sessionPanel.hidden = true;
          showMessage("Fyers session cleared.", "success");
        } catch (error) {
          showMessage(error instanceof Error ? error.message : "Could not clear Fyers session.", "error");
        }
      });

      const query = new URLSearchParams(window.location.search);
      const callbackAppId = query.get("appId");
      if (callbackAppId) {
        appId.value = callbackAppId;
        sessionAppId.value = callbackAppId;
      }
      if (query.get("login") === "success") {
        showMessage("Fyers login completed. Enter the service API key above and retrieve session details.", "success");
      } else if (query.get("login") === "failed") {
        showMessage("Fyers login failed. Check the app details and try again.", "error");
      }
      if (window.location.search) window.history.replaceState(null, "", "/fyers");
    </script>
  </body>
</html>`;
}
