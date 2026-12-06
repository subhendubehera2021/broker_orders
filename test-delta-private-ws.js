import { createHmac } from "node:crypto";
import { emitKeypressEvents } from "node:readline";

const ENDPOINT = "wss://socket-ind.testnet.deltaex.org";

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
  console.log("Authentication request sent.");
}

async function main() {
  let apiKey = process.env.DELTA_DEMO_WS_API_KEY?.trim() ||
    (await promptHidden("Delta Demo API key (input hidden): ")).trim();
  let apiSecret = process.env.DELTA_DEMO_WS_API_SECRET?.trim() ||
    (await promptHidden("Delta Demo API secret (input hidden): ")).trim();
  if (!apiKey || !apiSecret) throw new Error("Both API key and secret are required.");

  console.log(`Connecting to ${ENDPOINT}`);
  const socket = new WebSocket(ENDPOINT);
  let authenticated = false;

  process.once("SIGINT", () => {
    console.log("\nClosing WebSocket…");
    socket.close(1000, "Test stopped");
  });

  socket.addEventListener("open", () => {
    console.log("Connected. Enabling heartbeat.");
    socket.send(JSON.stringify({ type: "enable_heartbeat" }));
    sendAuthentication(socket, apiKey, apiSecret);
    apiKey = "";
    apiSecret = "";
  });
  socket.addEventListener("message", event => {
    let message;
    try {
      message = JSON.parse(typeof event.data === "string" ? event.data : "");
    } catch (error) {
      console.error("Could not parse WebSocket message:", error.message);
      return;
    }

    console.log(JSON.stringify(message, null, 2));
    if (message.type === "ping") {
      socket.send(JSON.stringify({ type: "pong" }));
      return;
    }
    if (message.type !== "key-auth") return;
    if (message.success !== true) {
      console.error("Authentication failed; check the Delta Demo API credentials.");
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
    console.log("Subscribed to BTCUSD orders and positions.");
  });
  socket.addEventListener("error", () => {
    console.error("WebSocket connection error.");
  });
  socket.addEventListener("close", event => {
    console.log(JSON.stringify({
      code: event.code,
      reason: event.reason,
      wasClean: event.wasClean,
      authenticated
    }, null, 2));
  });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
