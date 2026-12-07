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
    <nav><a href="/">Live price</a><a href="/candles">Last 24 hours · 1 minute</a><a href="/database">SQLite data</a></nav>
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
