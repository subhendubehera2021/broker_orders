export const LOGIN_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Admin login · BTCUSD</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #080d14; color: #eef6ff; }
    main { width: min(440px, calc(100% - 32px)); padding: 28px; border: 1px solid #ffffff20; border-radius: 14px; background: #101b2a; }
    .eyebrow { color: #87a4c2; letter-spacing: .14em; font-size: 12px; text-transform: uppercase; }
    h1 { margin: 8px 0; font-size: 26px; }
    p { color: #a9bdd3; line-height: 1.5; }
    label { display: block; margin: 18px 0 8px; color: #a9bdd3; }
    input, button { width: 100%; min-height: 42px; padding: 9px 12px; border: 1px solid #ffffff2a; border-radius: 8px; background: #0b1420; color: #eef6ff; font: inherit; }
    button { margin-top: 12px; cursor: pointer; background: #18324d; }
    button:hover { background: #244666; }
    button:disabled { cursor: wait; opacity: .6; }
    #error { min-height: 1.5em; margin-top: 12px; color: #ff9a9a; }
    a { color: #85c7ff; text-decoration: none; }
  </style>
</head>
<body>
  <main>
    <div class="eyebrow">BTCUSD · Durable Object SQLite</div>
    <h1>Admin login</h1>
    <p>Sign in to view and manage database records. Your session expires after one hour.</p>
    <form id="login-form">
      <label for="password">Admin password</label>
      <input id="password" type="password" autocomplete="current-password" required autofocus>
      <button id="submit" type="submit">Sign in</button>
    </form>
    <div id="error" role="alert" aria-live="polite"></div>
    <a href="/">Back to live price</a>
  </main>
  <script>
    const form = document.querySelector("#login-form");
    const password = document.querySelector("#password");
    const button = document.querySelector("#submit");
    const error = document.querySelector("#error");
    form.addEventListener("submit", async event => {
      event.preventDefault();
      button.disabled = true;
      error.textContent = "";
      try {
        const response = await fetch("/api/admin/login", {
          method: "POST",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: password.value })
        });
        const result = await response.json();
        password.value = "";
        if (!response.ok) throw new Error(result.error || "Login failed");
        location.replace("/database");
      } catch (loginError) {
        error.textContent = loginError.message;
      } finally {
        button.disabled = false;
      }
    });
  </script>
</body>
</html>`;
