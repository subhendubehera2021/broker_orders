import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Api, TelegramClient } from "teleproto";
import { NewMessage } from "teleproto/events/index.js";
import { StringSession } from "teleproto/sessions/index.js";
import {
  buildKotakOrder,
  createKotakOrderTag,
  isLemonnOrderEnabled,
  isVipChannelOrderEnabled,
  KOTAK_ORDER_URL,
} from "./kotak-order.js";
import { parseSignalMessage, parseVipSignalMessage } from "./signal-parser.js";

const ORDER_CHAT_IDS = new Set([
  "-1002053098410",
  "-1005712356223",
]);
const VIP_ORDER_CHAT_IDS = new Set(["-1003796348249", "-1006040333102"]);
const KEEPALIVE_MS = 5 * 60 * 1000;
const RETRY_MS = 60 * 1000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function jsonResponse(body, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

async function readJson(request) {
  const raw = await request.text();
  if (raw.length > 16_384) {
    throw new HttpError(413, "Request body is too large.");
  }

  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Expected a JSON object.");
    }
    return value;
  } catch {
    throw new HttpError(400, "Request body must be a JSON object.");
  }
}

export class TelegramService {
  constructor(env, dataDirectory) {
    this.env = env;
    this.dataDirectory = dataDirectory;
    this.statePath = path.join(dataDirectory, "telegram-state.json");
    this.client = null;
    this.clientReady = false;
    this.connectionPromise = null;
    this.reconnecting = false;
    this.reconnectingAt = 0;
    this.orderQueue = Promise.resolve();
    this.session = "";
    this.loginFlow = null;
    this.phase = "needs_login";
    this.phoneNumber = null;
    this.phoneCodeHash = null;
    this.codeDelivery = null;
    this.eventStreams = new Set();
    this.keepaliveTimer = null;
    this.state = { session: "", loginFlow: null, orders: {} };
    this.selectedChatIds = (env.TELEGRAM_CHAT_IDS ?? "")
      .split(",")
      .map((chatId) => chatId.trim())
      .filter(Boolean);

    this.ready = (async () => {
      await mkdir(this.dataDirectory, { recursive: true, mode: 0o700 });
      await chmod(this.dataDirectory, 0o700);
      try {
        this.state = JSON.parse(await readFile(this.statePath, "utf8"));
      } catch (error) {
        if (error.code !== "ENOENT") {
          throw error;
        }
      }
      if (!this.state || typeof this.state !== "object" || Array.isArray(this.state)) {
        throw new Error("Telegram state file must contain a JSON object.");
      }
      this.state.session ??= "";
      this.state.loginFlow ??= null;
      this.state.orders ??= {};
      if (typeof this.state.session !== "string"
        || (this.state.loginFlow !== null && typeof this.state.loginFlow !== "object")
        || typeof this.state.orders !== "object"
        || Array.isArray(this.state.orders)) {
        throw new Error("Telegram state file has an invalid format.");
      }
      this.session = this.state.session;
      this.loginFlow = this.state.loginFlow;
      this.phase = this.loginFlow?.phase ?? (this.session ? "disconnected" : "needs_login");
      this.phoneNumber = this.loginFlow?.phoneNumber ?? null;
      this.phoneCodeHash = this.loginFlow?.phoneCodeHash ?? null;
      this.codeDelivery = this.loginFlow?.codeDelivery ?? null;
    })();
  }

  async start() {
    await this.ready;
    if (!this.session && !this.loginFlow) {
      return;
    }

    try {
      await this.ensureClient();
      this.scheduleKeepalive();
    } catch (error) {
      console.error("Telegram reconnect failed:", error.message);
      this.scheduleKeepalive(RETRY_MS);
    }
  }

  async saveState() {
    const temporaryPath = `${this.statePath}.${process.pid}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(this.state)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await chmod(temporaryPath, 0o600);
    await rename(temporaryPath, this.statePath);
  }

  scheduleKeepalive(delay = KEEPALIVE_MS) {
    clearTimeout(this.keepaliveTimer);
    if (!this.session && !this.loginFlow) {
      this.keepaliveTimer = null;
      return;
    }

    this.keepaliveTimer = setTimeout(async () => {
      try {
        await this.ensureClient();
        if (this.phase === "authorized" && this.client) {
          this.session = this.client.session.save();
          this.state.session = this.session;
          await this.saveState();
        }
        this.scheduleKeepalive();
      } catch (error) {
        console.error("Telegram reconnect failed:", error.message);
        this.scheduleKeepalive(RETRY_MS);
      }
    }, delay);
  }

  async fetch(request) {
    try {
      await this.ready;
      const url = new URL(request.url);

      if (request.method === "GET" && url.pathname === "/api/status") {
        await this.ensureClient();
        return jsonResponse(this.status());
      }
      if (request.method === "GET" && url.pathname === "/api/events") {
        await this.ensureClient();
        if (this.phase !== "authorized") {
          throw new HttpError(409, "Authorize a Telegram account before opening the message stream.");
        }
        return this.createEventStream();
      }
      if (request.method === "GET" && url.pathname === "/api/chats") {
        await this.ensureClient();
        if (this.phase !== "authorized") {
          throw new HttpError(409, "Authorize a Telegram account before listing chats.");
        }
        return jsonResponse(await this.listChats());
      }

      if (request.method !== "POST") {
        throw new HttpError(405, "Use GET or POST for this endpoint.");
      }

      const body = await readJson(request);
      if (url.pathname === "/api/login/start") {
        return jsonResponse(await this.startLogin(body.phoneNumber));
      }
      if (url.pathname === "/api/login/code") {
        return jsonResponse(await this.verifyCode(body.code));
      }
      if (url.pathname === "/api/login/password") {
        return jsonResponse(await this.verifyPassword(body.password));
      }

      throw new HttpError(404, "Endpoint not found.");
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 502;
      const message = error instanceof HttpError
        ? error.message
        : "Telegram request failed. Check server logs and try again.";
      console.error("Telegram service request failed:", error.message);
      return jsonResponse({ error: message }, status);
    }
  }

  async close() {
    clearTimeout(this.keepaliveTimer);
    for (const subscriber of this.eventStreams) {
      this.removeEventStream(subscriber);
      try {
        subscriber.controller.close();
      } catch (error) {
        console.warn("Could not close live message stream:", error.message);
      }
    }
    if (this.client) {
      await this.client.disconnect();
    }
  }

  async ensureClient() {
    if (this.clientReady && this.client) {
      const reconnectionPending = this.reconnecting
        && Date.now() - this.reconnectingAt < 10 * 60 * 1000;
      if (!this.client.disconnected || reconnectionPending) {
        return;
      }
    }
    if (this.connectionPromise) {
      await this.connectionPromise;
      return;
    }

    this.connectionPromise = this.restoreClient();
    try {
      await this.connectionPromise;
    } finally {
      this.connectionPromise = null;
    }
  }

  async restoreClient() {
    const session = this.loginFlow?.session ?? this.session;
    if (!session) {
      this.phase = "needs_login";
      return;
    }

    if (this.client) {
      await this.client.disconnect().catch((error) => {
        console.error("Telegram client disconnect failed:", error.message);
      });
    }

    const client = this.createClient(session);
    this.client = client;
    try {
      await client.connect();
    } catch (error) {
      await client.disconnect().catch((disconnectError) => {
        console.error("Telegram client cleanup failed:", disconnectError.message);
      });
      this.client = null;
      throw error;
    }

    this.clientReady = true;

    if (this.loginFlow) {
      this.phase = this.loginFlow.phase;
      return;
    }

    if (await client.checkAuthorization()) {
      this.phase = "authorized";
      this.registerMessageHandler();
      this.scheduleKeepalive();
      return;
    }

    this.phase = "needs_login";
    await client.disconnect();
    this.client = null;
    this.clientReady = false;
  }

  createClient(session) {
    const apiId = Number(this.env.TELEGRAM_API_ID);
    const apiHash = this.env.TELEGRAM_API_HASH?.trim();
    if (!Number.isSafeInteger(apiId) || apiId <= 0 || !apiHash) {
      throw new HttpError(503, "Telegram API credentials are not configured.");
    }

    const client = new TelegramClient(
      new StringSession(session),
      apiId,
      apiHash,
      { connectionRetries: 5 },
    );
    client.onReconnecting(() => {
      this.reconnecting = true;
      this.reconnectingAt = Date.now();
      console.warn("Telegram connection is recovering.");
    });
    client.onReconnect(() => {
      this.reconnecting = false;
      this.reconnectingAt = 0;
      console.log("Telegram connection recovered.");
    });
    return client;
  }

  async startLogin(phoneNumber) {
    await this.ensureClient();
    if (this.phase === "authorized") {
      throw new HttpError(409, "This Telegram account is already connected.");
    }
    if (typeof phoneNumber !== "string" || !/^\+[1-9]\d{6,14}$/.test(phoneNumber)) {
      throw new HttpError(400, "Enter a phone number with country code, such as +15551234567.");
    }

    if (this.client) {
      await this.client.disconnect();
    }
    this.client = this.createClient("");
    this.clientReady = false;
    this.loginFlow = null;
    this.state.loginFlow = null;
    await this.saveState();

    try {
      await this.client.connect();
      const delivery = await this.client.sendCode({
        apiId: Number(this.env.TELEGRAM_API_ID),
        apiHash: this.env.TELEGRAM_API_HASH,
      }, phoneNumber);
      if (delivery.emailRequired || delivery.emailCodeSent) {
        throw new HttpError(
          501,
          "Telegram requested email verification; this flow supports phone/app codes only.",
        );
      }

      this.phoneNumber = phoneNumber;
      this.phoneCodeHash = delivery.phoneCodeHash;
      this.codeDelivery = delivery.isCodeViaApp ? "Telegram app" : "SMS or Telegram";
      this.phase = "awaiting_code";
      this.clientReady = true;
      await this.saveLoginFlow();
      console.log("Telegram login code requested.");
      return this.status();
    } catch (error) {
      await this.client.disconnect().catch((disconnectError) => {
        console.error("Telegram client cleanup failed:", disconnectError.message);
      });
      this.client = null;
      this.clientReady = false;
      this.phase = "needs_login";
      this.phoneNumber = null;
      this.phoneCodeHash = null;
      this.loginFlow = null;
      this.state.loginFlow = null;
      await this.saveState();
      throw error;
    }
  }

  async verifyCode(code) {
    await this.ensureClient();
    this.requirePhase("awaiting_code");
    if (typeof code !== "string" || !code.trim() || code.length > 32) {
      throw new HttpError(400, "Enter the login code sent by Telegram.");
    }

    try {
      const authorization = await this.client.invoke(new Api.auth.SignIn({
        phoneNumber: this.phoneNumber,
        phoneCodeHash: this.phoneCodeHash,
        phoneCode: code.trim(),
      }));
      if (authorization instanceof Api.auth.AuthorizationSignUpRequired) {
        throw new HttpError(409, "This login flow supports existing Telegram accounts only.");
      }
      if (!(authorization instanceof Api.auth.Authorization)) {
        throw new Error("Telegram returned an unexpected authorization response.");
      }
      await this.finishLogin();
      return this.status();
    } catch (error) {
      if (error.errorMessage === "SESSION_PASSWORD_NEEDED") {
        this.phase = "awaiting_password";
        await this.saveLoginFlow();
        return this.status();
      }
      if (error.errorMessage === "PHONE_CODE_INVALID" || error.errorMessage === "PHONE_CODE_EXPIRED") {
        throw new HttpError(400, "The login code is invalid or expired. Request a new code and try again.");
      }
      throw error;
    }
  }

  async verifyPassword(password) {
    await this.ensureClient();
    this.requirePhase("awaiting_password");
    if (typeof password !== "string" || !password) {
      throw new HttpError(400, "Enter your Telegram two-step verification password.");
    }

    let authenticationError;
    try {
      await this.client.signInWithPassword(
        { apiId: Number(this.env.TELEGRAM_API_ID), apiHash: this.env.TELEGRAM_API_HASH },
        {
          password: async () => password,
          onError: (error) => {
            authenticationError = error;
            return true;
          },
        },
      );
      await this.finishLogin();
      return this.status();
    } catch (error) {
      if (authenticationError?.errorMessage === "PASSWORD_HASH_INVALID") {
        throw new HttpError(400, "Two-step verification failed. Check the password and try again.");
      }
      throw error;
    }
  }

  async saveLoginFlow() {
    this.loginFlow = {
      phoneNumber: this.phoneNumber,
      phoneCodeHash: this.phoneCodeHash,
      codeDelivery: this.codeDelivery,
      phase: this.phase,
      session: this.client.session.save(),
    };
    this.state.loginFlow = this.loginFlow;
    await this.saveState();
    this.scheduleKeepalive();
  }

  async finishLogin() {
    this.phase = "authorized";
    this.session = this.client.session.save();
    this.loginFlow = null;
    this.state.session = this.session;
    this.state.loginFlow = null;
    await this.saveState();
    this.registerMessageHandler();
    this.scheduleKeepalive();
    console.log("Telegram account authorized; listening for incoming messages.");
  }

  registerMessageHandler() {
    this.client.addEventHandler(async (event) => {
      const message = event.message;
      const chatId = message.chatId?.toString() ?? null;

      if (this.selectedChatIds.length > 0 && !this.selectedChatIds.includes(chatId ?? "")) {
        return;
      }

      const payload = {
        receivedAt: new Date().toISOString(),
        sentAt: new Date(Number(message.date) * 1000).toISOString(),
        messageId: message.id,
        chatId,
        senderId: message.senderId?.toString() ?? null,
        text: message.message ?? "",
        mediaType: message.media?.className ?? null,
      };
      const serialized = JSON.stringify(payload);
      this.broadcastMessage(serialized);
      if (VIP_ORDER_CHAT_IDS.has(chatId)) {
        const signal = parseVipSignalMessage(payload.text, payload.sentAt);
        if (signal) {
          console.log(JSON.stringify({ event: "parsed_signal", ...signal }));
          const enabled = isVipChannelOrderEnabled(this.env);
          this.orderQueue = this.orderQueue
            .then(() => this.submitKotakOrder(
              signal,
              chatId,
              message.id,
              enabled,
              "KOTAK_VIP_CHANNEL_ORDERS_ENABLED",
            ))
            .catch((error) => {
              console.error("Kotak order processing failed:", error.message);
            });
          await this.orderQueue;
        }
      } else if (ORDER_CHAT_IDS.has(chatId)) {
        const signal = parseSignalMessage(payload.text, payload.sentAt);
        if (signal) {
          console.log(JSON.stringify({ event: "parsed_signal", ...signal }));
          const enabled = isLemonnOrderEnabled(this.env);
          this.orderQueue = this.orderQueue
            .then(() => this.submitKotakOrder(
              signal,
              chatId,
              message.id,
              enabled,
              "KOTAK_LEMONN_ORDERS_ENABLED",
            ))
            .catch((error) => {
              console.error("Kotak order processing failed:", error.message);
            });
          await this.orderQueue;
        }
      }
    }, new NewMessage({ incoming: true }));

    console.log(
      this.selectedChatIds.length === 0
        ? "Logging messages from all chats."
        : `Logging messages from ${this.selectedChatIds.length} selected chat(s).`,
    );
  }

  async submitKotakOrder(signal, chatId, messageId, enabled, enableFlag) {
    if (!enabled) {
      console.log(JSON.stringify({
        event: "order_blocked",
        chatId,
        messageId,
        reason: `${enableFlag} is not true.`,
      }));
      return;
    }

    if (signal.side === "SELL") {
      console.log(JSON.stringify({ event: "order_skipped", chatId, messageId, reason: "SELL signals are disabled." }));
      return;
    }

    const apiKey = this.env.KOTAK_API_KEY?.trim();
    if (!apiKey) {
      console.error("Order not sent: configure the KOTAK_API_KEY environment variable.");
      return;
    }

    let order;
    try {
      order = buildKotakOrder(
        signal,
        this.env,
        createKotakOrderTag(signal),
      );
    } catch (error) {
      console.error("Order not sent:", error.message);
      return;
    }

    const storageKey = `kotakOrder:${chatId}:${messageId}`;
    try {
      if (this.state.orders[storageKey]) {
        console.warn(JSON.stringify({ event: "order_duplicate_skipped", chatId, messageId }));
        return;
      }
      this.state.orders[storageKey] = {
        state: "submitting",
        submittedAt: new Date().toISOString(),
        order,
      };
      await this.saveState();
    } catch (error) {
      console.error("Order not sent: could not persist the duplicate-protection record.", error.message);
      return;
    }

    try {
      const response = await fetch(KOTAK_ORDER_URL, {
        method: "POST",
        headers: {
          accept: "application/json",
          "x-api-key": apiKey,
          "content-type": "application/json",
        },
        body: JSON.stringify(order),
        signal: AbortSignal.timeout(15_000),
      });
      const responseBody = await response.text();
      this.state.orders[storageKey] = {
        state: response.ok ? "submitted" : "failed",
        submittedAt: new Date().toISOString(),
        status: response.status,
        order,
      };
      await this.saveState();
      console.log(JSON.stringify({
        event: response.ok ? "order_response" : "order_failed",
        chatId,
        messageId,
        status: response.status,
        order,
        response: responseBody,
      }));
    } catch (error) {
      this.state.orders[storageKey] = {
        state: "unknown",
        submittedAt: new Date().toISOString(),
        order,
      };
      await this.saveState().catch((storageError) => {
        console.error("Could not save the uncertain order outcome:", storageError.message);
      });
      console.error(JSON.stringify({
        event: "order_outcome_unknown",
        chatId,
        messageId,
        order,
        error: error.message,
        retry: false,
      }));
    }
  }

  createEventStream() {
    const encoder = new TextEncoder();
    let subscriber;
    const stream = new ReadableStream({
      start: (controller) => {
        subscriber = { controller, heartbeat: null };
        this.eventStreams.add(subscriber);
        controller.enqueue(encoder.encode("retry: 3000\n: connected\n\n"));
        subscriber.heartbeat = setInterval(() => {
          this.enqueueEvent(subscriber, encoder.encode(": keepalive\n\n"));
        }, 15_000);
      },
      cancel: () => this.removeEventStream(subscriber),
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
      },
    });
  }

  broadcastMessage(serialized) {
    const event = new TextEncoder().encode(`event: message\ndata: ${serialized}\n\n`);
    for (const subscriber of this.eventStreams) {
      this.enqueueEvent(subscriber, event);
    }
  }

  enqueueEvent(subscriber, event) {
    try {
      subscriber.controller.enqueue(event);
    } catch (error) {
      this.removeEventStream(subscriber);
      console.warn("Closing disconnected message stream:", error.message);
    }
  }

  removeEventStream(subscriber) {
    if (!subscriber || !this.eventStreams.delete(subscriber)) {
      return;
    }
    clearInterval(subscriber.heartbeat);
  }

  async listChats() {
    const dialogs = await this.client.getDialogs({});
    return {
      chats: dialogs
        .filter((dialog) => dialog.id !== undefined && dialog.id !== null)
        .map((dialog) => ({
          chatId: dialog.id.toString(),
          title: dialog.name ?? dialog.title ?? "Unknown chat",
          type: dialog.isUser ? "user" : dialog.isChannel ? "channel" : "group",
          lastMessageAt: dialog.date
            ? new Date(Number(dialog.date) * 1000).toISOString()
            : null,
        })),
    };
  }

  requirePhase(expected) {
    if (this.phase !== expected || !this.client) {
      throw new HttpError(409, "The login flow is not at the required step. Check status and try again.");
    }
  }

  status() {
    return { status: this.phase, delivery: this.codeDelivery };
  }
}
