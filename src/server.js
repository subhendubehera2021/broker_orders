import { createServer } from "node:http";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SETUP_PAGE } from "./setup-page.js";
import { TelegramService } from "./telegram-service.js";

const setupPageHeaders = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
};

function jsonResponse(body, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function isAuthorized(request, setupToken) {
  return request.headers.get("authorization") === `Bearer ${setupToken}`;
}

export function createHttpServer({ service, env }) {
  return createServer(async (incoming, outgoing) => {
    try {
      const url = new URL(incoming.url, `http://${incoming.headers.host ?? "localhost"}`);
      if (incoming.method === "GET" && (url.pathname === "/" || url.pathname === "/chats")) {
        outgoing.writeHead(200, setupPageHeaders);
        outgoing.end(SETUP_PAGE);
        return;
      }

      if (incoming.method === "GET" && url.pathname === "/healthz") {
        outgoing.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        outgoing.end(JSON.stringify({ status: "ok" }));
        return;
      }

      if (!env.SETUP_TOKEN || env.SETUP_TOKEN.length < 32) {
        const response = jsonResponse({ error: "Configure a setup token with at least 32 characters." }, 503);
        sendResponse(response, outgoing);
        return;
      }
      if (incoming.headers.authorization !== `Bearer ${env.SETUP_TOKEN}`) {
        sendResponse(jsonResponse({ error: "Unauthorized." }, 401), outgoing);
        return;
      }
      if (!env.TELEGRAM_API_ID || !env.TELEGRAM_API_HASH) {
        sendResponse(jsonResponse({ error: "Telegram API credentials are not configured." }, 503), outgoing);
        return;
      }
      const chatIds = (env.TELEGRAM_CHAT_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
      if (chatIds.some((id) => !/^-?\d+$/.test(id))) {
        sendResponse(
          jsonResponse({ error: "TELEGRAM_CHAT_IDS must contain comma-separated numeric chat IDs." }, 503),
          outgoing,
        );
        return;
      }

      const requestOptions = {
        method: incoming.method,
        headers: { authorization: incoming.headers.authorization },
      };
      if (incoming.method !== "GET" && incoming.method !== "HEAD") {
        requestOptions.body = Readable.toWeb(incoming);
        requestOptions.duplex = "half";
      }
      const request = new Request(url, requestOptions);
      sendResponse(await service.fetch(request), outgoing);
    } catch (error) {
      console.error("HTTP request failed:", error.message);
      if (outgoing.headersSent) {
        outgoing.destroy(error);
      } else {
        outgoing.writeHead(500, { "content-type": "application/json", "cache-control": "no-store" });
        outgoing.end(JSON.stringify({ error: "Internal server error." }));
      }
    }
  });
}

function sendResponse(response, outgoing) {
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) {
    outgoing.end();
    return;
  }

  const body = Readable.fromWeb(response.body);
  outgoing.on("close", () => body.destroy());
  body.on("error", (error) => {
    console.error("HTTP response stream failed:", error.message);
    outgoing.destroy(error);
  });
  body.pipe(outgoing);
}

function validateEnvironment(env) {
  if (!env.SETUP_TOKEN || env.SETUP_TOKEN.length < 32) {
    throw new Error("Set SETUP_TOKEN to a random value of at least 32 characters.");
  }
  if (!Number.isSafeInteger(Number(env.TELEGRAM_API_ID)) || Number(env.TELEGRAM_API_ID) <= 0) {
    throw new Error("Set TELEGRAM_API_ID to your Telegram API ID.");
  }
  if (!env.TELEGRAM_API_HASH?.trim()) {
    throw new Error("Set TELEGRAM_API_HASH to your Telegram API hash.");
  }
  const chatIds = (env.TELEGRAM_CHAT_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  if (chatIds.some((id) => !/^-?\d+$/.test(id))) {
    throw new Error("TELEGRAM_CHAT_IDS must contain comma-separated numeric chat IDs.");
  }
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT must be an integer from 1 to 65535.");
  }
  return port;
}

async function main() {
  const port = validateEnvironment(process.env);
  const dataDirectory = path.resolve(process.env.DATA_DIR ?? "./data");
  const service = new TelegramService(process.env, dataDirectory);
  await service.start();
  const server = createHttpServer({ service, env: process.env });
  const host = process.env.HOST ?? "0.0.0.0";
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  console.log(`Telegram setup server listening on ${host}:${port}.`);

  let stopping = false;
  const stop = async (signal) => {
    if (stopping) {
      return;
    }
    stopping = true;
    console.log(`Received ${signal}; shutting down.`);
    const serverClosed = new Promise((resolve) => {
      server.close(resolve);
    });
    try {
      await service.close();
    } catch (error) {
      console.error("Telegram client shutdown failed:", error.message);
      process.exitCode = 1;
    }
    const serverError = await serverClosed;
    if (serverError) {
      console.error("HTTP server shutdown failed:", serverError.message);
      process.exitCode = 1;
    }
  };
  process.once("SIGINT", () => { void stop("SIGINT"); });
  process.once("SIGTERM", () => { void stop("SIGTERM"); });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error("Could not start Telegram server:", error.message);
    process.exitCode = 1;
  });
}
