import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import app from "../src/app.js";

test("Express app serves root and nested API routes", async (t) => {
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const { port } = server.address();
  for (const path of ["/api/health", "/api/internal/health"]) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok" });
  }

  const authStatus = await fetch(
    `http://127.0.0.1:${port}/api/deltaexchange/auth/status`,
  );
  assert.equal(authStatus.status, 200);
  assert.deepEqual(await authStatus.json(), {
    configured: false,
    environment: "production",
  });
});
