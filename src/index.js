import { appendFile, chmod, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { fileURLToPath } from "node:url";
import { TelegramClient } from "teleproto";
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

const apiId = Number(process.env.TELEGRAM_API_ID);
const apiHash = process.env.TELEGRAM_API_HASH?.trim();
const orderChatIds = new Set([
  "-1002053098410",
  "-1005712356223",
]);
const vipOrderChatIds = new Set(["-1003796348249", "-1006040333102"]);
const configuredChatIds = process.env.TELEGRAM_CHAT_IDS
  ?.split(",")
  .map((chatId) => chatId.trim())
  .filter(Boolean) ?? [];

if (configuredChatIds.some((chatId) => !/^-?\d+$/.test(chatId))) {
  throw new Error("TELEGRAM_CHAT_IDS must be a comma-separated list of numeric chat IDs.");
}

const selectedChatIds = new Set(configuredChatIds);
const orderAttemptPath = fileURLToPath(new URL("../.telegram-order-attempts", import.meta.url));
let attemptedOrderKeys;

try {
  const attempts = await readFile(orderAttemptPath, "utf8");
  attemptedOrderKeys = new Set(attempts.split(/\r?\n/).filter(Boolean));
} catch (error) {
  if (error.code !== "ENOENT") {
    throw error;
  }
  attemptedOrderKeys = new Set();
}

if (!Number.isSafeInteger(apiId) || apiId <= 0) {
  throw new Error("Set TELEGRAM_API_ID in your .env file to your Telegram API ID.");
}

if (!apiHash) {
  throw new Error("Set TELEGRAM_API_HASH in your .env file to your Telegram API hash.");
}

const sessionPath = fileURLToPath(new URL("../.telegram-session", import.meta.url));
const session = await readFile(sessionPath, "utf8").catch((error) => {
  if (error.code === "ENOENT") {
    return "";
  }
  throw error;
});

const client = new TelegramClient(
  new StringSession(session.trim()),
  apiId,
  apiHash,
  { connectionRetries: 5 },
);

const terminal = createInterface({ input: stdin, output: stdout });
const askForPassword = () => {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Two-step verification requires an interactive terminal.");
  }

  terminal.close();
  stdout.write("Two-step verification password: ");
  stdin.setRawMode(true);
  stdin.resume();

  return new Promise((resolve, reject) => {
    let password = "";
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdout.write("\n");
    };
    const onData = (chunk) => {
      for (const character of chunk.toString()) {
        if (character === "\u0003" || character === "\u0004") {
          cleanup();
          reject(new Error("Password entry canceled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          resolve(password);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          password = [...password].slice(0, -1).join("");
        } else if (character >= " ") {
          password += character;
        }
      }
    };

    stdin.on("data", onData);
  });
};

try {
  await client.start({
    phoneNumber: async () => (
      process.env.TELEGRAM_PHONE_NUMBER?.trim()
      || await terminal.question("Telegram phone number (with country code): ")
    ),
    password: askForPassword,
    phoneCode: async () => terminal.question("Telegram login code: "),
    onError: (error) => console.error("Telegram authentication error:", error),
  });
} finally {
  terminal.close();
}

await writeFile(sessionPath, `${client.session.save()}\n`, {
  encoding: "utf8",
  mode: 0o600,
});
await chmod(sessionPath, 0o600);

console.log("Listening for incoming Telegram messages. Press Ctrl+C to stop.");
console.log(
  selectedChatIds.size === 0
    ? "Logging messages from all chats."
    : `Logging messages from ${selectedChatIds.size} selected chat(s).`,
);

async function submitKotakOrder(signal, chatId, messageId, enabled, enableFlag) {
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

  const apiKey = process.env.KOTAK_API_KEY?.trim();
  if (!apiKey) {
    console.error("Order not sent: configure KOTAK_API_KEY in .env.");
    return;
  }

  let order;
  try {
    order = buildKotakOrder(
      signal,
      process.env,
      createKotakOrderTag(signal),
    );
  } catch (error) {
    console.error("Order not sent:", error.message);
    return;
  }

  const attemptKey = `${chatId}:${messageId}`;
  if (attemptedOrderKeys.has(attemptKey)) {
    console.warn(JSON.stringify({ event: "order_duplicate_skipped", chatId, messageId }));
    return;
  }

  attemptedOrderKeys.add(attemptKey);
  try {
    await appendFile(orderAttemptPath, `${attemptKey}\n`, { encoding: "utf8", mode: 0o600 });
  } catch (error) {
    attemptedOrderKeys.delete(attemptKey);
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
    console.log(JSON.stringify({
      event: response.ok ? "order_response" : "order_failed",
      chatId,
      messageId,
      status: response.status,
      order,
      response: responseBody,
    }));
  } catch (error) {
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

client.addEventHandler(async (event) => {
  const message = event.message;
  const chatId = message.chatId?.toString() ?? null;

  if (selectedChatIds.size > 0 && !selectedChatIds.has(chatId ?? "")) {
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

  if (vipOrderChatIds.has(chatId)) {
    const signal = parseVipSignalMessage(payload.text, payload.sentAt);
    if (signal) {
      console.log(JSON.stringify({ event: "parsed_signal", ...signal }));
      const enabled = isVipChannelOrderEnabled(process.env);
      await submitKotakOrder(
        signal,
        chatId,
        message.id,
        enabled,
        "KOTAK_VIP_CHANNEL_ORDERS_ENABLED",
      );
    }
  } else if (orderChatIds.has(chatId)) {
    const signal = parseSignalMessage(payload.text, payload.sentAt);
    if (signal) {
      console.log(JSON.stringify({ event: "parsed_signal", ...signal }));
      const enabled = isLemonnOrderEnabled(process.env);
      await submitKotakOrder(
        signal,
        chatId,
        message.id,
        enabled,
        "KOTAK_LEMONN_ORDERS_ENABLED",
      );
    }
  }
}, new NewMessage({ incoming: true }));

try {
  const dialogs = await client.getDialogs({});
  console.log(`Available Telegram chats (${dialogs.length}):`);
  for (const dialog of dialogs) {
    console.log(JSON.stringify({
      chatId: dialog.id?.toString() ?? null,
      title: dialog.name ?? dialog.title ?? "Unknown chat",
      type: dialog.isUser ? "user" : dialog.isChannel ? "channel" : "group",
    }));
  }
} catch (error) {
  console.error("Could not load Telegram chat IDs at startup:", error);
}

await new Promise((resolve, reject) => {
  let stopping = false;
  const stop = (signal) => {
    if (stopping) {
      return;
    }

    stopping = true;
    console.log(`Received ${signal}; disconnecting from Telegram.`);
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
    void client.disconnect().then(resolve, reject);
  };
  const onSigint = () => stop("SIGINT");
  const onSigterm = () => stop("SIGTERM");

  process.once("SIGINT", onSigint);
  process.once("SIGTERM", onSigterm);
});
