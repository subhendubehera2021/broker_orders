import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import apiHandler from "../api/index.js";

test("Vercel API entry forwards rewritten routes to Express", async (t) => {
  const server = createServer(apiHandler);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const { port } = server.address();
  for (const path of [
    "/api/index?__vercel_route=health",
    "/api/index?__vercel_route=internal%2Fhealth",
  ]) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok" });
  }

  const authStatus = await fetch(
    `http://127.0.0.1:${port}/api/index?__vercel_route=deltaexchange%2Fauth%2Fstatus`,
  );
  assert.equal(authStatus.status, 200);
  assert.deepEqual(await authStatus.json(), {
    configured: false,
    environment: "production",
  });
});
