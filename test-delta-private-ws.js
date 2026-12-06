import { createHmac } from "node:crypto";
import { emitKeypressEvents } from "node:readline";

const ENDPOINT = "wss://socket-ind.testnet.deltaex.org";
const ORDER_WEBHOOK_URL = process.env.DELTA_ORDER_WEBHOOK_URL?.trim();

async function forwardOrderUpdate(message, token) {
  const response = await fetch(ORDER_WEBHOOK_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(message)
  });
  const responseBody = await response.text();
  console.log(`Order webhook response (HTTP ${response.status}):`, responseBody);

  if (!response.ok) {
    console.error(`Order webhook request failed: HTTP ${response.status}`);
  }
}

function promptHidden(label) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    if (!input.isTTY || typeof input.setRawMode !== "function") {
      reject(new Error("Run this command in an interactive terminal."));
      return;
    }

    let value = "";
    const cleanup = () => {
      input.off("keypress", onKeypress);
      input.setRawMode(false);
    };
    const onKeypress = (character, key = {}) => {
      if (key.ctrl && key.name === "c") {
        cleanup();
        process.stdout.write("\n");
        reject(new Error("Credential prompt cancelled."));
      } else if (key.name === "return" || key.name === "enter") {
        cleanup();
        process.stdout.write("\n");
        resolve(value);
      } else if (key.name === "backspace") {
        value = value.slice(0, -1);
      } else if (!key.ctrl && !key.meta && character) {
        value += character;
      }
    };

    emitKeypressEvents(input);
    process.stdout.write(label);
    input.setRawMode(true);
    input.resume();
    input.on("keypress", onKeypress);
  });
}

function sendAuthentication(socket, apiKey, apiSecret) {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", apiSecret)
    .update(`GET${timestamp}/live`)
    .digest("hex");
  socket.send(JSON.stringify({
    type: "key-auth",
    payload: {
      "api-key": apiKey,
      timestamp,
      signature
    }
  }));
}

function safeWebhookUrl(value) {
  const url = new URL(value);
  return `${url.origin}${url.pathname}`;
}

async function main() {
  let apiKey = process.env.DELTA_DEMO_WS_API_KEY?.trim() ||
    (await promptHidden("Delta Demo API key (input hidden): ")).trim();
  let apiSecret = process.env.DELTA_DEMO_WS_API_SECRET?.trim() ||
    (await promptHidden("Delta Demo API secret (input hidden): ")).trim();
  if (!apiKey || !apiSecret) throw new Error("Both API key and secret are required.");
  if (!ORDER_WEBHOOK_URL) throw new Error("DELTA_ORDER_WEBHOOK_URL is required.");
  const webhookToken = process.env.DELTA_ORDER_WEBHOOK_TOKEN?.trim();
  if (!webhookToken) throw new Error("DELTA_ORDER_WEBHOOK_TOKEN is required.");

  console.info(`DELTA_ORDER_WEBHOOK_URL: ${safeWebhookUrl(ORDER_WEBHOOK_URL)}`);

  const socket = new WebSocket(ENDPOINT);
  let authenticated = false;

  process.once("SIGINT", () => {
    socket.close(1000, "Test stopped");
  });

  socket.addEventListener("open", () => {
    socket.send(JSON.stringify({ type: "enable_heartbeat" }));
    sendAuthentication(socket, apiKey, apiSecret);
    apiKey = "";
    apiSecret = "";
  });
  socket.addEventListener("message", async event => {
    let message;
    try {
      message = JSON.parse(typeof event.data === "string" ? event.data : "");
    } catch {
      process.exitCode = 1;
      socket.close();
      return;
    }

    if (message.type === "ping") {
      socket.send(JSON.stringify({ type: "pong" }));
      return;
    }
    if (message.type === "orders") {
      try {
        await forwardOrderUpdate(message, webhookToken);
      } catch (error) {
        console.error("Failed to forward order update:", error);
      }
      if (message.state === "closed") {
        console.log(JSON.stringify(message, null, 2));
      }
      return;
    }
    if (message.type !== "key-auth") return;
    if (message.success !== true) {
      console.error(JSON.stringify(message, null, 2));
      process.exitCode = 1;
      socket.close();
      return;
    }

    authenticated = true;
    socket.send(JSON.stringify({
      type: "subscribe",
      payload: {
        channels: ["orders", "positions"].map(name => ({
          name,
          symbols: ["BTCUSD"]
        }))
      }
    }));
  });
  socket.addEventListener("error", () => {
    process.exitCode = 1;
    socket.close();
  });
  socket.addEventListener("close", event => {
    if (!authenticated || event.code !== 1000) process.exitCode = 1;
  });
}

await main();
