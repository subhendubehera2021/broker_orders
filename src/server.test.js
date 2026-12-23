import assert from "node:assert/strict";
import test from "node:test";
import { createHttpServer } from "./server.js";

async function withServer(env, callback, service = {
  async fetch() {
    return Response.json({ status: "needs_login" });
  },
}) {
  const server = createHttpServer({ service, env });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
}

test("serves setup pages with browser security headers and a health endpoint", async () => {
  await withServer({}, async (baseUrl) => {
    const page = await fetch(baseUrl);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.match(await page.text(), /Telegram listener setup/);

    const chats = await fetch(`${baseUrl}/chats`);
    assert.equal(chats.status, 200);
    assert.deepEqual(await (await fetch(`${baseUrl}/healthz`)).json(), { status: "ok" });
  });
});

test("protects the API and forwards authenticated requests to the Telegram service", async () => {
  const token = "a".repeat(32);
  let serviceCalls = 0;
  const service = {
    async fetch(request) {
      serviceCalls += 1;
      if (request.method === "POST") {
        return Response.json(await request.json());
      }
      return Response.json({ status: "authorized" });
    },
  };
  const env = {
    SETUP_TOKEN: token,
    TELEGRAM_API_ID: "12345",
    TELEGRAM_API_HASH: "api-hash",
  };
  const server = createHttpServer({ service, env });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const unauthorized = await fetch(`${baseUrl}/api/status`);
    assert.equal(unauthorized.status, 401);
    const authorized = await fetch(`${baseUrl}/api/status`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(authorized.status, 200);
    assert.deepEqual(await authorized.json(), { status: "authorized" });
    const login = await fetch(`${baseUrl}/api/login/start`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ phoneNumber: "+15551234567" }),
    });
    assert.equal(login.status, 200);
    assert.deepEqual(await login.json(), { phoneNumber: "+15551234567" });
    assert.equal(serviceCalls, 2);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});

test("rejects malformed chat filters before dispatching to the service", async () => {
  const token = "b".repeat(32);
  let serviceCalls = 0;
  const service = {
    async fetch() {
      serviceCalls += 1;
      return Response.json({ status: "needs_login" });
    },
  };
  await withServer({
    SETUP_TOKEN: token,
    TELEGRAM_API_ID: "12345",
    TELEGRAM_API_HASH: "api-hash",
    TELEGRAM_CHAT_IDS: "not-an-id",
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/status`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /numeric chat IDs/);
    assert.equal(serviceCalls, 0);
  }, service);
});
