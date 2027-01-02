import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import {
  KotakNeoError,
  type AuthenticatedSession,
  type CancelOrderInput,
  type ModifyOrderInput,
  type PlaceNiftyOptionOrderInput,
} from "../src/kotak-neo/client.js";

const config: AppConfig = {
  host: "127.0.0.1",
  port: 3000,
  apiKey: "SKB9178",
  neoMarketToken: "bharati-market-data-token",
  openOrderPriceStep: 1,
  autoSellStopLossRupees: 5,
  webAccessPasscode: "SKB9178",
  kotakNeo: {
    apiBaseUrl: "https://kotak.example/",
    consumerKey: "test-consumer-key",
    mobileNumber: "+910000000000",
    ucc: "TESTUCC",
    mpin: "654321",
    financialKey: "test-financial-key",
    totpLoginPath: "test/login",
    totpValidatePath: "test/validate",
    scripMasterPath: "script-details/1.0/masterscrip/file-paths",
    marginPath: "quick/user/check-margin",
    orderBookPath: "quick/user/orders",
    placeOrderPath: "quick/order/rule/ms/place",
    cancelOrderPath: "quick/order/cancel",
    modifyOrderPath: "quick/order/vr/modify",
    historicalDataPath: "market-data/1.0/historical/details",
    orderSource: "NEOTRADEAPI",
    quotesPath: "script-details/1.0/quotes/neosymbol/{neo_symbols}/{quote_type}",
    niftyIndexToken: "Nifty 50",
    niftyIndexSegment: "nse_cm",
    requestTimeoutMs: 1000,
  },
};

const authenticatedSession: AuthenticatedSession = {
  sid: "private-sid",
  tradeToken: "private-trade-token",
};

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("app routes", () => {
  it("allows the Brinto web app and localhost origins to make cross-origin API requests", async () => {
    const app = buildApp({ config });
    apps.push(app);

    for (const origin of [
      "https://tv.brinto.in",
      "https://trade.brinto.in",
      "http://localhost:5173",
      "https://localhost:3000",
      "http://127.0.0.1:8080",
      "http://[::1]:3000",
    ]) {
      const response = await app.inject({
        method: "OPTIONS",
        url: "/api/kotak-neo/auth/login",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type,x-api-key",
        },
      });

      assert.equal(response.statusCode, 204, origin);
      assert.equal(response.headers["access-control-allow-origin"], origin);
      assert.match(String(response.headers["access-control-allow-methods"]), /POST/);
      assert.match(String(response.headers["access-control-allow-headers"]), /content-type/i);
      assert.match(String(response.headers["access-control-allow-headers"]), /x-api-key/i);
    }

    const untrustedOriginResponse = await app.inject({
      method: "OPTIONS",
      url: "/api/kotak-neo/auth/login",
      headers: {
        origin: "https://untrusted.example",
        "access-control-request-method": "POST",
      },
    });
    assert.equal(untrustedOriginResponse.headers["access-control-allow-origin"], undefined);
  });

  it("serves the login page without caching it", async () => {
    const app = buildApp({ config });
    apps.push(app);

    const response = await app.inject({ url: "/" });

    assert.equal(response.statusCode, 200);
    assert.match(String(response.headers["content-type"] ?? ""), /text\/html/);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.match(response.body, /Registered mobile number/);
    assert.match(response.body, /Authenticator code/);
    assert.match(response.body, /value="\+910000000000" readonly/);
    assert.match(response.body, /value="TESTUCC" readonly/);
    assert.match(response.body, /href="\/docs\/">Open API Documentation/);
    assert.match(response.body, /fetch\(apiBasePath \+ "\/auth\/login"/);
    assert.match(response.body, /href="\/runtime-status">Runtime status/);
  });

  it("serves the runtime status dashboard without caching it", async () => {
    const app = buildApp({ config });
    apps.push(app);

    const response = await app.inject("/runtime-status");

    assert.equal(response.statusCode, 200);
    assert.match(String(response.headers["content-type"] ?? ""), /text\/html/);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.match(response.body, /Runtime status/);
    assert.match(response.body, /fetch\("\/api\/runtime\/statuses"/);
    assert.match(response.body, /fetch\(service\.controlUrl/);
    assert.match(response.body, /https:\/\/btc-trades\.ssinvestmentisland\.workers\.dev\/api\/runtime\/control/);
    assert.match(response.body, /https:\/\/broker-orders\.subhendubehera-tech\.workers\.dev\/api\/runtime\/control/);
    assert.match(response.body, /body: JSON\.stringify\(\{ enabled \}\)/);
    assert.match(response.body, /credentials: "include"/);
    assert.match(response.body, /allow this page’s origin and session credentials via CORS/);
    assert.match(response.body, /console\.error\("Runtime control request failed"/);
    assert.match(response.body, /window\.confirm/);
    assert.match(response.body, /orderUpdates/);
    assert.doesNotMatch(response.body, /x-api-key|control-key/);
    assert.doesNotMatch(response.body, /setInterval/);
  });

  it("aggregates status requests through the app and reports unavailable services", async () => {
    const requestedUrls: string[] = [];
    const app = buildApp({
      config,
      runtimeStatusFetch: async (input) => {
        requestedUrls.push(String(input));
        if (String(input).includes("btc-trades")) {
          return new Response(
            JSON.stringify({
              enabled: true,
              feed: "connected",
              orderUpdates: "reconnecting",
              ltp: 46336.5,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("Unavailable", { status: 503 });
      },
    });
    apps.push(app);

    const response = await app.inject("/api/runtime/statuses");

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(requestedUrls, [
      "https://btc-trades.ssinvestmentisland.workers.dev/api/runtime/status",
      "https://broker-orders.subhendubehera-tech.workers.dev/api/runtime/status",
    ]);
    assert.deepEqual(
      response.json().statuses.map(
        ({ name, available, error, status }: {
          name: string;
          available: boolean;
          error?: string;
          status?: unknown;
        }) => ({
          name,
          available,
          ...(error ? { error } : {}),
          ...(status ? { status } : {}),
        }),
      ),
      [
        {
          name: "BTC Trades",
          available: true,
          status: {
            enabled: true,
            feed: "connected",
            orderUpdates: "reconnecting",
            ltp: 46336.5,
          },
        },
        {
          name: "Broker Orders",
          available: false,
          error: "HTTP 503",
        },
      ],
    );
  });

  it("serves Swagger UI and OpenAPI document", async () => {
    const app = buildApp({ config });
    apps.push(app);

    const docs = await app.inject("/docs/");
    const spec = await app.inject("/docs/json");

    assert.equal(docs.statusCode, 200);
    assert.match(docs.body, /swagger-ui/i);
    assert.equal(spec.statusCode, 200);
    const openapi = spec.json();
    assert.equal(openapi.openapi, "3.0.3");
    assert.equal(openapi.info.title, "Broker Orders API");
    assert.deepEqual(openapi.components.securitySchemes.AppApiKey, {
      type: "apiKey",
      in: "header",
      name: "x-api-key",
    });
    assert.ok(openapi.paths["/api/paytm-money/auth/login"]);
    assert.ok(openapi.paths["/api/paytm-money/auth/callback"]);
    assert.ok(openapi.paths["/api/fyers/auth/login"].post);
    assert.ok(openapi.paths["/api/fyers/auth/callback"].get);
    assert.ok(openapi.paths["/api/fyers/auth/session-details"].get);
    assert.ok(openapi.paths["/api/fyers/auth/logout"].post);
    assert.equal(openapi.paths["/api/fyers/tv-historical/auth/login"], undefined);
    assert.equal(openapi.paths["/api/pfyers/auth/login"], undefined);
    assert.deepEqual(
      openapi.paths["/api/fyers/auth/login"].post.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/fyers/auth/session-details"].get.security,
      [{ AppApiKey: [] }],
    );
    assert.ok(openapi.paths["/api/paytm-money/user-details"]);
    assert.ok(openapi.paths["/api/paytm-money/orders"]);
    assert.ok(openapi.paths["/api/paytm-money/orders/regular"]);
    assert.ok(openapi.paths["/api/paytm-money/orders/regular/modify"]);
    assert.ok(openapi.paths["/api/paytm-money/orders/regular/cancel"]);
    assert.ok(openapi.paths["/api/delta-demo/orders"]);
    assert.ok(openapi.paths["/api/delta-prod/orders"].post);
    assert.ok(openapi.paths["/api/delta-prod/orders"].put);
    assert.ok(openapi.paths["/api/delta-prod/orders"].delete);
    assert.ok(openapi.paths["/api/delta-demo/orders/btc-stop-market-entry"].post);
    assert.ok(openapi.paths["/api/delta-demo/orders/{orderId}/stop-loss"].post);
    assert.ok(openapi.paths["/api/delta-demo/orders/{orderId}/stop-loss"].put);
    assert.ok(openapi.paths["/api/delta-demo/orders"].put);
    assert.ok(openapi.paths["/api/delta-demo/orders"].delete);
    assert.ok(openapi.paths["/api/delta-demo/orders/bracket"].post);
    assert.ok(openapi.paths["/api/delta-demo/orders/bracket"].put);
    assert.ok(openapi.paths["/api/delta-demo/positions/bracket"].post);
    assert.deepEqual(
      openapi.paths["/api/delta-demo/orders"].post.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/delta-prod/orders"].post.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/delta-prod/orders"].put.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/delta-prod/orders"].delete.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/delta-demo/orders/btc-stop-market-entry"].post.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/delta-demo/orders"].put.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/delta-demo/orders"].delete.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/delta-demo/orders/bracket"].post.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/delta-demo/orders/bracket"].put.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/delta-demo/positions/bracket"].post.security,
      [{ AppApiKey: [] }],
    );
    const bracketEntryRequestExample =
      openapi.paths["/api/delta-demo/orders/bracket"].post.requestBody.content[
        "application/json"
      ].example;
    assert.equal(bracketEntryRequestExample.product_symbol, "BTCUSD");
    assert.equal(bracketEntryRequestExample.product_id, 84);
    assert.equal(bracketEntryRequestExample.bracket_stop_loss_price, "44800");
    assert.equal(bracketEntryRequestExample.bracket_take_profit_price, "47000");
    assert.deepEqual(
      openapi.paths["/api/paytm-money/user-details"].get.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(openapi.paths["/api/paytm-money/orders"].get.security, [{ AppApiKey: [] }]);
    assert.deepEqual(
      openapi.paths["/api/paytm-money/orders/regular"].post.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/paytm-money/orders/regular/modify"].post.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      openapi.paths["/api/paytm-money/orders/regular/cancel"].post.security,
      [{ AppApiKey: [] }],
    );

    for (const [method, legacyPath] of [
      ["get", "/api/auth/session"],
      ["get", "/api/auth/session-details"],
      ["post", "/api/auth/login"],
      ["post", "/api/auth/logout"],
      ["post", "/api/options/nifty/order"],
      ["post", "/api/orders/buy-sl-limit"],
      ["post", "/api/orders/sell-sl-limit"],
      ["post", "/api/orders/cancel"],
      ["get", "/api/market-data/historical"],
    ] as const) {
      const operation = openapi.paths[legacyPath][method];
      assert.equal(operation.deprecated, true, legacyPath);
      assert.ok(openapi.paths[legacyPath.replace(/^\/api\//, "/api/kotak-neo/")][method]);
    }
  });

  it("does not expose the removed historical chart page or assets", async () => {
    const app = buildApp({ config });
    apps.push(app);

    for (const path of [
      "/historical-chart",
      "/assets/lightweight-charts.js",
      "/assets/liquidity-swing.js",
    ]) {
      const response = await app.inject(path);
      assert.equal(response.statusCode, 404, path);
    }
  });

  it("serves health status", async () => {
    const app = buildApp({ config });
    apps.push(app);

    const response = await app.inject("/health");
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: "ok" });
  });

  it("completes login without returning broker tokens", async () => {
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
      },
    });
    apps.push(app);

    const initial = await app.inject("/api/auth/session");
    assert.deepEqual(initial.json(), { authenticated: false, orderReady: false });

    const loginResponse = await app.inject({
      method: "POST",
      url: "/api/kotak-neo/auth/login",
      payload: { totp: "123456" },
    });
    assert.equal(loginResponse.statusCode, 200);
    assert.deepEqual(loginResponse.json(), { authenticated: true });

    const current = await app.inject("/api/auth/session");
    assert.deepEqual(current.json(), { authenticated: true, orderReady: true });
  });

  it("forwards Bharati's supplied trading symbol without local contract lookup", async () => {
    const bharatiConfig = {
      consumerKey: "bharati-consumer",
      mobileNumber: "+911111111111",
      ucc: "BHARATI",
      mpin: "123456",
      financialKey: "bharati-financial",
    };
    let loginInput: unknown;
    let orderSession: AuthenticatedSession | undefined;
    let orderInput: PlaceNiftyOptionOrderInput | undefined;
    let cancelledOrder: CancelOrderInput | undefined;
    let modifiedOrder: ModifyOrderInput | undefined;
    const bharatiSession = {
      sid: "bharati-sid",
      tradeToken: "bharati-token",
      baseUrl: "https://bharati-gateway.kotaksecurities.com/api/",
      feedUrl: "https://bharati-feed.kotaksecurities.com/apifeed",
      user: "BHARATI",
      rid: "bharati-request-id",
      serverId: "bharati-server-id",
    };
    const app = buildApp({
      config: { ...config, bharatiKotakNeo: bharatiConfig },
      bharatiKotakNeoClient: {
        async login(input) {
          loginInput = input;
          return bharatiSession;
        },
        async getOrderBook(session) {
          assert.deepEqual(session, bharatiSession);
          return {
            stat: "Ok",
            data: [
              {
                nOrdNo: "bharati-order-1",
                trdSym: "NIFTY26D1525850CE",
                ordSt: "complete",
              },
            ],
          };
        },
        async cancelOrder(session, input) {
          assert.deepEqual(session, bharatiSession);
          cancelledOrder = input;
          return { stat: "Ok", nOrdNo: input.orderNumber };
        },
        async modifyOrder(session, input) {
          assert.deepEqual(session, bharatiSession);
          modifiedOrder = input;
          return { stat: "Ok", nOrdNo: input.orderNumber };
        },
        async placeNiftyOptionOrder(session, input) {
          orderSession = session;
          orderInput = input;
          return { stat: "Ok", nOrdNo: "bharati-order" };
        },
      },
    });
    apps.push(app);

    const page = await app.inject("/bharati");
    assert.equal(page.statusCode, 200);
    assert.equal(page.headers["cache-control"], "no-store");
    assert.match(page.body, /Bharati · Kotak Neo/);
    assert.match(page.body, /api\/bharati\/kotak-neo/);
    assert.match(page.body, /value="\+911111111111" readonly/);
    assert.match(page.body, /value="BHARATI" readonly/);
    assert.match(page.body, /href="\/bharati\/orders">View order history/);
    const docs = await app.inject("/docs/json");
    assert.ok(
      docs.json().paths["/api/bharati/kotak-neo/options/nifty/order"].post,
    );
    assert.ok(docs.json().paths["/api/bharati/kotak-neo/orders"].get);
    assert.ok(docs.json().paths["/api/bharati/kotak-neo/orders/cancel"].post);
    assert.ok(docs.json().paths["/api/bharati/kotak-neo/orders/modify"].post);
    assert.ok(docs.json().paths["/api/bharati/kotak-neo/auth/session-details"].get);
    assert.deepEqual(
      docs.json().paths["/api/bharati/kotak-neo/auth/session-details"].get.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      docs.json().paths["/api/bharati/kotak-neo/options/nifty/order"].post.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      docs.json().paths["/api/bharati/kotak-neo/orders/cancel"].post.security,
      [{ AppApiKey: [] }],
    );
    assert.deepEqual(
      docs.json().paths["/api/bharati/kotak-neo/orders/modify"].post.security,
      [{ AppApiKey: [] }],
    );

    const initialSession = await app.inject("/api/bharati/kotak-neo/auth/session");
    assert.deepEqual(initialSession.json(), { authenticated: false, orderReady: false });
    const login = await app.inject({
      method: "POST",
      url: "/api/bharati/kotak-neo/auth/login",
      payload: { totp: "123456" },
    });
    assert.equal(login.statusCode, 200);
    assert.deepEqual(login.json(), { authenticated: true });
    assert.deepEqual(loginInput, {
      mobileNumber: bharatiConfig.mobileNumber,
      ucc: bharatiConfig.ucc,
      mpin: bharatiConfig.mpin,
      totp: "123456",
    });
    assert.deepEqual(
      (await app.inject("/api/auth/session")).json(),
      { authenticated: false, orderReady: false },
    );
    const bharatiSessionDetailsUnauthorized = await app.inject(
      "/api/bharati/kotak-neo/auth/session-details",
    );
    assert.equal(bharatiSessionDetailsUnauthorized.statusCode, 401);
    const bharatiSessionDetails = await app.inject({
      url: "/api/bharati/kotak-neo/auth/session-details",
      headers: { "x-api-key": config.apiKey },
    });
    assert.equal(bharatiSessionDetails.statusCode, 200);
    assert.deepEqual(bharatiSessionDetails.json(), {
      authenticated: true,
      session: bharatiSession,
      NEO_MARKET_TOKEN: "bharati-market-data-token",
    });
    const cancelWithoutApiKey = await app.inject({
      method: "POST",
      url: "/api/bharati/kotak-neo/orders/cancel",
      payload: { orderNumber: "bharati-order-1" },
    });
    assert.equal(cancelWithoutApiKey.statusCode, 401);
    const amoWithoutSymbol = await app.inject({
      method: "POST",
      url: "/api/bharati/kotak-neo/orders/cancel",
      headers: { "x-api-key": config.apiKey },
      payload: { orderNumber: "bharati-order-1", amo: "YES" },
    });
    assert.equal(amoWithoutSymbol.statusCode, 400);
    const cancelResponse = await app.inject({
      method: "POST",
      url: "/api/bharati/kotak-neo/orders/cancel",
      headers: { "x-api-key": config.apiKey },
      payload: {
        orderNumber: "bharati-order-1",
        amo: "YES",
        tradingSymbol: "NIFTY26D1525850CE",
      },
    });
    assert.equal(cancelResponse.statusCode, 200);
    assert.deepEqual(cancelResponse.json(), { stat: "Ok", nOrdNo: "bharati-order-1" });
    assert.deepEqual(cancelledOrder, {
      orderNumber: "bharati-order-1",
      amo: "YES",
      tradingSymbol: "NIFTY26D1525850CE",
    });

    const modifyInput: ModifyOrderInput = {
      orderNumber: "bharati-order-1",
      exchangeSegment: "nse_fo",
      tradingSymbol: "NIFTY26D1525850CE",
      transactionType: "B",
      quantity: "65",
      product: "MIS",
      orderType: "L",
      price: "105",
      validity: "DAY",
    };
    const modifyWithoutApiKey = await app.inject({
      method: "POST",
      url: "/api/bharati/kotak-neo/orders/modify",
      payload: modifyInput,
    });
    assert.equal(modifyWithoutApiKey.statusCode, 401);
    const modifyResponse = await app.inject({
      method: "POST",
      url: "/api/bharati/kotak-neo/orders/modify",
      headers: { "x-api-key": config.apiKey },
      payload: modifyInput,
    });
    assert.equal(modifyResponse.statusCode, 200);
    assert.deepEqual(modifyResponse.json(), { stat: "Ok", nOrdNo: "bharati-order-1" });
    assert.deepEqual(modifiedOrder, modifyInput);
    const ordersWithoutApiKey = await app.inject("/api/bharati/kotak-neo/orders");
    assert.equal(ordersWithoutApiKey.statusCode, 401);
    const orderBook = await app.inject({
      url: "/api/bharati/kotak-neo/orders",
      headers: { "x-api-key": config.apiKey },
    });
    assert.equal(orderBook.statusCode, 200);
    assert.equal(orderBook.json().data[0].trdSym, "NIFTY26D1525850CE");
    const ordersPage = await app.inject("/bharati/orders");
    assert.equal(ordersPage.statusCode, 200);
    assert.equal(ordersPage.headers["cache-control"], "no-store");
    assert.match(ordersPage.body, /Order history/);
    assert.match(ordersPage.body, /\/api\/bharati\/kotak-neo\/orders/);

    const body = {
      tradingSymbol: "NIFTY26D1525850CE",
      transactionType: "B",
      quantity: "65",
      product: "MIS",
      orderType: "L",
      price: "100",
      validity: "DAY",
      amo: "YES",
    };
    const missingApiKey = await app.inject({
      method: "POST",
      url: "/api/bharati/kotak-neo/options/nifty/order",
      payload: body,
    });
    assert.equal(missingApiKey.statusCode, 401);
    assert.equal(orderInput, undefined);

    const order = await app.inject({
      method: "POST",
      url: "/api/bharati/kotak-neo/options/nifty/order",
      headers: { "x-api-key": config.apiKey },
      payload: body,
    });
    assert.equal(order.statusCode, 200);
    assert.deepEqual(order.json(), { stat: "Ok", nOrdNo: "bharati-order" });
    assert.deepEqual(orderSession, bharatiSession);
    assert.equal(orderInput?.tradingSymbol, body.tradingSymbol);
    assert.equal(orderInput?.instrumentToken, undefined);
    assert.equal(orderInput?.quantity, "65");
    assert.equal(orderInput?.amo, "YES");
  });

  it("requires NEO_MARKET_TOKEN before returning Bharati session details", async () => {
    const app = buildApp({
      config: {
        ...config,
        neoMarketToken: undefined,
        bharatiKotakNeo: {
          consumerKey: "bharati-consumer",
          mobileNumber: "+911111111111",
          ucc: "BHARATI",
          mpin: "123456",
          financialKey: "bharati-financial",
        },
      },
      bharatiKotakNeoClient: {
        async login() {
          return authenticatedSession;
        },
      },
    });
    apps.push(app);

    const login = await app.inject({
      method: "POST",
      url: "/api/bharati/kotak-neo/auth/login",
      payload: { totp: "123456" },
    });
    assert.equal(login.statusCode, 200);

    const sessionDetails = await app.inject({
      url: "/api/bharati/kotak-neo/auth/session-details",
      headers: { "x-api-key": config.apiKey },
    });
    assert.equal(sessionDetails.statusCode, 503);
    assert.deepEqual(sessionDetails.json(), {
      error: "NEO_MARKET_TOKEN is not configured",
    });
  });

  it("documents and completes Paytm Money login without exposing broker tokens", async () => {
    let loginState: string | undefined;
    let usedAccessToken: string | undefined;
    let usedOrderAccessToken: string | undefined;
    let submittedOrder: unknown;
    let usedOrderBookToken: string | undefined;
    let usedModifyAccessToken: string | undefined;
    let modifiedOrder: unknown;
    let usedCancelAccessToken: string | undefined;
    let cancelledOrder: unknown;
    const details = {
      data: {
        kycName: "Example User",
        userId: 123,
        activeSegments: ["CASH", "FO"],
      },
    };
    const regularOrderResponse = {
      status: "success",
      message: "Order submitted successfully",
      data: [{ order_no: "order-123" }],
    };
    const orderBookResponse = {
      status: "success",
      message: "",
      data: [
        {
          order_no: "order-123",
          serial_no: "1",
          group_id: "1",
          ext_info: { total_qty: 2, rem_qty: 0 },
          broker_specific_field: "preserved",
        },
      ],
    };
    const app = buildApp({
      config,
      paytmMoneyClient: {
        createLoginUrl(state) {
          loginState = state;
          return new URL(`https://login.paytmmoney.com/merchant-login?state=${state}`);
        },
        async generateAccessToken(requestToken) {
          assert.equal(requestToken, "request-token");
          return {
            merchant_id: "148",
            channel_id: "API-148",
            api_key: "test-api-key",
            access_token: "private-access-token",
            public_access_token: "private-public-token",
            read_access_token: "private-read-token",
          };
        },
        async getUserDetails(accessToken) {
          usedAccessToken = accessToken;
          return details;
        },
        async getOrderBook(accessToken) {
          usedOrderBookToken = accessToken;
          return orderBookResponse;
        },
        async placeRegularOrder(accessToken, order) {
          usedOrderAccessToken = accessToken;
          submittedOrder = order;
          return regularOrderResponse;
        },
        async modifyRegularOrder(accessToken, order) {
          usedModifyAccessToken = accessToken;
          modifiedOrder = order;
          return regularOrderResponse;
        },
        async cancelRegularOrder(accessToken, order) {
          usedCancelAccessToken = accessToken;
          cancelledOrder = order;
          return regularOrderResponse;
        },
      },
    });
    apps.push(app);

    const notConfigured = buildApp({ config });
    apps.push(notConfigured);
    const unavailable = await notConfigured.inject("/api/paytm-money/auth/login");
    assert.equal(unavailable.statusCode, 503);

    const login = await app.inject("/api/paytm-money/auth/login");
    assert.equal(login.statusCode, 200);
    assert.ok(loginState);
    assert.equal(new URL(login.json().loginUrl).searchParams.get("state"), loginState);

    const invalidCallback = await app.inject({
      url: "/api/paytm-money/auth/callback?request_token=request-token&state=wrong",
    });
    assert.equal(invalidCallback.statusCode, 400);
    assert.deepEqual(invalidCallback.json(), {
      error: "Paytm Money login state does not match",
    });

    const callback = await app.inject({
      url: `/api/paytm-money/auth/callback?success=true&requestToken=request-token&state=${loginState}`,
    });
    assert.equal(callback.statusCode, 200);
    assert.deepEqual(callback.json(), { authenticated: true });
    assert.doesNotMatch(callback.body, /private-(?:access|public|read)-token/);

    const unauthorized = await app.inject("/api/paytm-money/user-details");
    assert.equal(unauthorized.statusCode, 401);

    const userDetails = await app.inject({
      url: "/api/paytm-money/user-details",
      headers: { "x-api-key": "SKB9178" },
    });
    assert.equal(userDetails.statusCode, 200);
    assert.deepEqual(userDetails.json(), details);
    assert.equal(usedAccessToken, "private-read-token");

    const unauthorizedOrderBook = await app.inject("/api/paytm-money/orders");
    assert.equal(unauthorizedOrderBook.statusCode, 401);
    assert.equal(usedOrderBookToken, undefined);

    const orderBook = await app.inject({
      url: "/api/paytm-money/orders",
      headers: { "x-api-key": "SKB9178" },
    });
    assert.equal(orderBook.statusCode, 200);
    assert.deepEqual(orderBook.json(), orderBookResponse);
    assert.equal(usedOrderBookToken, "private-read-token");

    const order = {
      txn_type: "B",
      exchange: "NSE",
      segment: "E",
      product: "I",
      security_id: "500570",
      quantity: 2,
      validity: "DAY",
      order_type: "LMT",
      price: 125,
      off_mkt_flag: "false",
    };
    const unauthorizedOrder = await app.inject({
      method: "POST",
      url: "/api/paytm-money/orders/regular",
      payload: order,
    });
    assert.equal(unauthorizedOrder.statusCode, 401);
    assert.equal(usedOrderAccessToken, undefined);

    const invalidStopOrder = await app.inject({
      method: "POST",
      url: "/api/paytm-money/orders/regular",
      headers: { "x-api-key": "SKB9178" },
      payload: { ...order, order_type: "SL" },
    });
    assert.equal(invalidStopOrder.statusCode, 400);
    assert.equal(usedOrderAccessToken, undefined);

    const orderResponse = await app.inject({
      method: "POST",
      url: "/api/paytm-money/orders/regular",
      headers: { "x-api-key": "SKB9178" },
      payload: order,
    });
    assert.equal(orderResponse.statusCode, 200);
    assert.deepEqual(orderResponse.json(), regularOrderResponse);
    assert.equal(usedOrderAccessToken, "private-access-token");
    assert.deepEqual(submittedOrder, order);

    const modification = {
      order_no: "order-123",
      serial_no: "1",
      group_id: "1",
      price: 124,
      ext_info: { total_qty: 2 },
    };
    const emptyModification = await app.inject({
      method: "POST",
      url: "/api/paytm-money/orders/regular/modify",
      headers: { "x-api-key": "SKB9178" },
      payload: {
        order_no: modification.order_no,
        serial_no: modification.serial_no,
        group_id: modification.group_id,
      },
    });
    assert.equal(emptyModification.statusCode, 400);
    assert.equal(usedModifyAccessToken, undefined);

    const modificationResponse = await app.inject({
      method: "POST",
      url: "/api/paytm-money/orders/regular/modify",
      headers: { "x-api-key": "SKB9178" },
      payload: modification,
    });
    assert.equal(modificationResponse.statusCode, 200);
    assert.deepEqual(modificationResponse.json(), regularOrderResponse);
    assert.equal(usedModifyAccessToken, "private-access-token");
    assert.deepEqual(modifiedOrder, modification);

    const cancellation = {
      order_no: "order-123",
      serial_no: "1",
      group_id: "1",
      ext_info: { total_qty: 2 },
    };
    const incompleteCancellation = await app.inject({
      method: "POST",
      url: "/api/paytm-money/orders/regular/cancel",
      headers: { "x-api-key": "SKB9178" },
      payload: { order_no: cancellation.order_no, serial_no: cancellation.serial_no },
    });
    assert.equal(incompleteCancellation.statusCode, 400);
    assert.equal(usedCancelAccessToken, undefined);

    const cancellationResponse = await app.inject({
      method: "POST",
      url: "/api/paytm-money/orders/regular/cancel",
      headers: { "x-api-key": "SKB9178" },
      payload: cancellation,
    });
    assert.equal(cancellationResponse.statusCode, 200);
    assert.deepEqual(cancellationResponse.json(), regularOrderResponse);
    assert.equal(usedCancelAccessToken, "private-access-token");
    assert.deepEqual(cancelledOrder, cancellation);

    const logout = await app.inject({
      method: "POST",
      url: "/api/paytm-money/auth/logout",
      headers: { "x-api-key": "SKB9178" },
    });
    assert.equal(logout.statusCode, 200);
    assert.deepEqual(logout.json(), { authenticated: false });

    const noSession = await app.inject({
      url: "/api/paytm-money/user-details",
      headers: { "x-api-key": "SKB9178" },
    });
    assert.equal(noSession.statusCode, 404);
    const noOrderBookSession = await app.inject({
      url: "/api/paytm-money/orders",
      headers: { "x-api-key": "SKB9178" },
    });
    assert.equal(noOrderBookSession.statusCode, 404);
  });

  it("clears session state on logout", async () => {
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
      },
    });
    apps.push(app);

    await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { totp: "123456" },
    });

    const logoutResponse = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
    });
    assert.equal(logoutResponse.statusCode, 200);
    assert.deepEqual(logoutResponse.json(), { authenticated: false });

    const current = await app.inject("/api/auth/session");
    assert.deepEqual(current.json(), { authenticated: false, orderReady: false });
  });

  it("returns stored login session details when valid x-api-key header is provided", async () => {
    const detailedSession: AuthenticatedSession = {
      sid: "session-sid-123",
      tradeToken: "trade-token-456",
      baseUrl: "https://broker.example/",
      user: "TESTUCC",
    };
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return detailedSession;
        },
      },
    });
    apps.push(app);

    const unauthorized = await app.inject({
      method: "GET",
      url: "/api/auth/session-details",
      headers: { "x-api-key": "wrong-key" },
    });
    assert.equal(unauthorized.statusCode, 401);

    const notFound = await app.inject({
      method: "GET",
      url: "/api/auth/session-details",
      headers: { "x-api-key": "SKB9178" },
    });
    assert.equal(notFound.statusCode, 404);

    await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { totp: "123456" },
    });

    const success = await app.inject({
      method: "GET",
      url: "/api/auth/session-details",
      headers: { "x-api-key": "SKB9178" },
    });
    assert.equal(success.statusCode, 200);
    assert.deepEqual(success.json(), {
      authenticated: true,
      session: detailedSession,
    });
  });

  it("requires authentication before placing a NIFTY option order", async () => {
    let orderCalls = 0;
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async placeNiftyOptionOrder() {
          orderCalls += 1;
          return { stat: "Ok" };
        },
      },
    });
    apps.push(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/options/nifty/order",
      payload: {
        expiry: "30JAN2030",
        tradingSymbol: "NIFTY30JAN2030CE",
        transactionType: "B",
        quantity: "25",
        product: "MIS",
        orderType: "L",
        price: "100",
        validity: "DAY",
      },
    });

    assert.equal(response.statusCode, 401);
    assert.equal(orderCalls, 0);
  });

  it("returns a clear configuration error when live order settings are absent", async () => {
    const { placeOrderPath: _placeOrderPath, orderSource: _orderSource, ...kotakNeo } =
      config.kotakNeo;
    const app = buildApp({
      config: { ...config, kotakNeo },
      authClient: {
        async login() {
          return authenticatedSession;
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const response = await app.inject({
      method: "POST",
      url: "/api/options/nifty/order",
      payload: {
        expiry: "30JAN2030",
        tradingSymbol: "NIFTY30JAN2030CE",
        transactionType: "B",
        quantity: "25",
        product: "MIS",
        orderType: "L",
        price: "100",
        validity: "DAY",
      },
    });

    assert.equal(response.statusCode, 503);
    assert.match(response.json().error, /KOTAK_NEO_PLACE_ORDER_PATH and KOTAK_NEO_ORDER_SOURCE/);
  });

  it("returns a clear configuration error when cancel order setting is absent", async () => {
    const { cancelOrderPath: _cancelOrderPath, ...kotakNeo } = config.kotakNeo;
    const app = buildApp({
      config: { ...config, kotakNeo },
      authClient: {
        async login() {
          return authenticatedSession;
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const response = await app.inject({
      method: "POST",
      url: "/api/orders/cancel",
      payload: { orderNumber: "2105199703091997" },
    });

    assert.equal(response.statusCode, 503);
    assert.match(response.json().error, /KOTAK_NEO_CANCEL_ORDER_PATH/);
  });

  it("rejects orders for unlisted contracts and quantities that are not whole lots", async () => {
    const expiryEpoch = String(Date.UTC(2030, 0, 30) / 1000 - 315_511_200);
    const csv = [
      "pSymbol,pInstType,pSymbolName,pTrdSymbol,pOptionType,pExpiryDate,dStrikePrice;,lLotSize",
      `123,OPTIDX,NIFTY,NIFTY30JAN2030CE,CE,${expiryEpoch},2500000,25`,
    ].join("\n");
    let orderCalls = 0;
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return { ...authenticatedSession, serverId: "test-server-id" };
        },
        async placeNiftyOptionOrder() {
          orderCalls += 1;
          return { stat: "Ok" };
        },
      },
      optionChainCsvLoader: async () => csv,
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const basePayload = {
      expiry: "30JAN2030",
      tradingSymbol: "NIFTY30JAN2030CE",
      transactionType: "B",
      quantity: "25",
      product: "MIS",
      orderType: "L",
      price: "100",
      validity: "DAY",
    };
    const unknownContract = await app.inject({
      method: "POST",
      url: "/api/options/nifty/order",
      payload: { ...basePayload, tradingSymbol: "NIFTY30JAN2030PE" },
    });
    const fractionalLot = await app.inject({
      method: "POST",
      url: "/api/options/nifty/order",
      payload: { ...basePayload, quantity: "20" },
    });

    assert.equal(unknownContract.statusCode, 400);
    assert.equal(fractionalLot.statusCode, 400);
    assert.equal(orderCalls, 0);
  });

  it("submits a validated NIFTY order using the contract from the local Scrip Master", async () => {
    const expiryEpoch = String(Date.UTC(2030, 0, 30) / 1000 - 315_511_200);
    const csv = [
      "pSymbol,pInstType,pSymbolName,pTrdSymbol,pOptionType,pExpiryDate,dStrikePrice;,lLotSize",
      `123,OPTIDX,NIFTY,NIFTY30JAN2030CE,CE,${expiryEpoch},2500000,25`,
    ].join("\n");
    let orderSession: AuthenticatedSession | undefined;
    let orderInput: unknown;
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return { ...authenticatedSession, serverId: "server-id" };
        },
        async placeNiftyOptionOrder(session, input) {
          orderSession = session;
          orderInput = input;
          return { stat: "Ok", nOrdNo: "order-id" };
        },
      },
      optionChainCsvLoader: async () => csv,
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const response = await app.inject({
      method: "POST",
      url: "/api/options/nifty/order",
      payload: {
        expiry: "30JAN2030",
        tradingSymbol: "NIFTY30JAN2030CE",
        transactionType: "B",
        quantity: "50",
        product: "MIS",
        orderType: "L",
        price: "100",
        validity: "DAY",
        tag: "test-order",
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { stat: "Ok", nOrdNo: "order-id" });
    assert.deepEqual(orderSession, { ...authenticatedSession, serverId: "server-id" });
    assert.deepEqual(orderInput, {
      tradingSymbol: "NIFTY30JAN2030CE",
      instrumentToken: "123",
      transactionType: "B",
      quantity: "50",
      product: "MIS",
      orderType: "L",
      price: "100",
      validity: "DAY",
      amo: "NO",
      disclosedQuantity: "0",
      marketProtection: "0",
      triggerPrice: "0",
      tag: "test-order",
    });
  });

  it("accepts each documented NIFTY order type and sends bracket parameters", async () => {
    const expiryEpoch = String(Date.UTC(2030, 0, 30) / 1000 - 315_511_200);
    const csv = [
      "pSymbol,pInstType,pSymbolName,pTrdSymbol,pOptionType,pExpiryDate,dStrikePrice;,lLotSize",
      `123,OPTIDX,NIFTY,NIFTY30JAN2030CE,CE,${expiryEpoch},2500000,25`,
    ].join("\n");
    const submittedOrders: unknown[] = [];
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async placeNiftyOptionOrder(_session, input) {
          submittedOrders.push(input);
          return { stat: "Ok" };
        },
      },
      optionChainCsvLoader: async () => csv,
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const basePayload = {
      expiry: "30JAN2030",
      tradingSymbol: "NIFTY30JAN2030CE",
      transactionType: "B",
      quantity: "25",
      product: "MIS",
      orderType: "L",
      price: "100",
      validity: "DAY",
    };
    const orderVariations = [
      { orderType: "L" },
      { orderType: "MKT", price: "0" },
      { orderType: "SL", triggerPrice: "90" },
      { orderType: "SL-M", price: "0", triggerPrice: "90" },
      { product: "CO", triggerPrice: "90" },
      {
        product: "BO",
        squareOffType: "Ticks",
        stopLossType: "Absolute",
        stopLossValue: "10",
        squareOffValue: "20",
        trailingStopLoss: "N",
        trailingSlValue: "0",
      },
    ];

    for (const variation of orderVariations) {
      const response = await app.inject({
        method: "POST",
        url: "/api/options/nifty/order",
        payload: { ...basePayload, ...variation },
      });
      assert.equal(response.statusCode, 200, response.body);
    }

    assert.equal(submittedOrders.length, orderVariations.length);
    assert.equal(
      (submittedOrders[5] as { instrumentToken: string }).instrumentToken,
      "123",
    );
    assert.equal(
      (submittedOrders[5] as { trailingSlValue: string }).trailingSlValue,
      "0",
    );
  });

  it("rejects CNC and MTF products for NIFTY F&O", async () => {
    let orderCalls = 0;
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async placeNiftyOptionOrder() {
          orderCalls += 1;
          return { stat: "Ok" };
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    for (const product of ["CNC", "MTF"]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/options/nifty/order",
        payload: {
          expiry: "30JAN2030",
          tradingSymbol: "NIFTY30JAN2030CE",
          transactionType: "B",
          quantity: "25",
          product,
          orderType: "L",
          price: "100",
          validity: "DAY",
        },
      });
      assert.equal(response.statusCode, 400);
      assert.match(response.json().error, new RegExp(product));
    }
    assert.equal(orderCalls, 0);
  });

  it("rejects a BUY stop-limit order whose limit is below its trigger", async () => {
    let orderCalls = 0;
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return { ...authenticatedSession, serverId: "test-server-id" };
        },
        async placeNiftyOptionOrder() {
          orderCalls += 1;
          return { stat: "Ok" };
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const response = await app.inject({
      method: "POST",
      url: "/api/options/nifty/order",
      payload: {
        expiry: "30JAN2030",
        tradingSymbol: "NIFTY30JAN2030CE",
        transactionType: "B",
        quantity: "25",
        product: "MIS",
        orderType: "SL",
        price: "100",
        triggerPrice: "101",
        validity: "DAY",
      },
    });

    assert.equal(response.statusCode, 400);
    assert.match(response.json().error, /greater than or equal/);
    assert.equal(orderCalls, 0);
  });

  it("places a simplified BUY SL-Limit order with minimal body data", async () => {
    const expiryEpoch = String(Date.UTC(2030, 0, 30) / 1000 - 315_511_200);
    const csv = [
      "pSymbol,pInstType,pSymbolName,pTrdSymbol,pOptionType,pExpiryDate,dStrikePrice;,lLotSize",
      `123,OPTIDX,NIFTY,NIFTY30JAN2030CE,CE,${expiryEpoch},2500000,25`,
    ].join("\n");
    let submittedInput: unknown;
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async placeNiftyOptionOrder(_session, input) {
          submittedInput = input;
          return { stat: "Ok", nOrdNo: "order-sl-1" };
        },
      },
      optionChainCsvLoader: async () => csv,
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const response = await app.inject({
      method: "POST",
      url: "/api/orders/buy-sl-limit",
      payload: {
        tradingSymbol: "NIFTY30JAN2030CE",
        quantity: "25",
        triggerPrice: "105",
        amo: "NO",
      },
    });

    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), { stat: "Ok", nOrdNo: "order-sl-1" });
    assert.deepEqual(submittedInput, {
      tradingSymbol: "NIFTY30JAN2030CE",
      instrumentToken: "123",
      transactionType: "B",
      quantity: "25",
      product: "MIS",
      orderType: "SL",
      price: "105.10",
      validity: "DAY",
      amo: "NO",
      disclosedQuantity: "0",
      marketProtection: "0",
      triggerPrice: "105.00",
    });
  });

  it("places simplified SELL SL-Limit orders with the limit below the trigger", async () => {
    const expiryEpoch = String(Date.UTC(2030, 0, 30) / 1000 - 315_511_200);
    const csv = [
      "pSymbol,pInstType,pSymbolName,pTrdSymbol,pOptionType,pExpiryDate,dStrikePrice;,lLotSize",
      `123,OPTIDX,NIFTY,NIFTY30JAN2030CE,CE,${expiryEpoch},2500000,25`,
    ].join("\n");
    const submittedInputs: PlaceNiftyOptionOrderInput[] = [];
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async placeNiftyOptionOrder(_session, input) {
          submittedInputs.push(input);
          return { stat: "Ok" };
        },
      },
      optionChainCsvLoader: async () => csv,
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const triggerResponse = await app.inject({
      method: "POST",
      url: "/api/orders/sell-sl-limit",
      payload: {
        tradingSymbol: "NIFTY30JAN2030CE",
        quantity: "25",
        triggerPrice: "105",
        amo: "NO",
      },
    });
    const priceResponse = await app.inject({
      method: "POST",
      url: "/api/orders/sell-sl-limit",
      payload: {
        tradingSymbol: "NIFTY30JAN2030CE",
        quantity: "25",
        price: "102.50",
        amo: "NO",
      },
    });

    assert.equal(triggerResponse.statusCode, 200, triggerResponse.body);
    assert.equal(priceResponse.statusCode, 200, priceResponse.body);
    assert.deepEqual(
      submittedInputs.map(({ transactionType, orderType, price, triggerPrice }) => ({
        transactionType,
        orderType,
        price,
        triggerPrice,
      })),
      [
        { transactionType: "S", orderType: "SL", price: "104.90", triggerPrice: "105.00" },
        { transactionType: "S", orderType: "SL", price: "102.50", triggerPrice: "102.60" },
      ],
    );

    const invalidResponse = await app.inject({
      method: "POST",
      url: "/api/orders/sell-sl-limit",
      payload: {
        tradingSymbol: "NIFTY30JAN2030CE",
        quantity: "25",
        triggerPrice: "0.05",
      },
    });
    assert.equal(invalidResponse.statusCode, 400);
    assert.equal(submittedInputs.length, 2);
  });

  it("requires authentication before cancelling an order", async () => {
    let cancelCalls = 0;
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async cancelOrder() {
          cancelCalls += 1;
          return { stat: "Ok" };
        },
      },
    });
    apps.push(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/orders/cancel",
      payload: { orderNumber: "2105199703091997" },
    });

    assert.equal(response.statusCode, 401);
    assert.equal(cancelCalls, 0);
  });

  it("validates required orderNumber and AMO tradingSymbol when cancelling", async () => {
    let cancelCalls = 0;
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async cancelOrder() {
          cancelCalls += 1;
          return { stat: "Ok" };
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });

    const missingOrderNo = await app.inject({
      method: "POST",
      url: "/api/orders/cancel",
      payload: { amo: "NO" },
    });
    assert.equal(missingOrderNo.statusCode, 400);
    assert.match(missingOrderNo.json().error, /orderNumber/);

    const missingAmoSymbol = await app.inject({
      method: "POST",
      url: "/api/orders/cancel",
      payload: { orderNumber: "2105199703091997", amo: "YES" },
    });
    assert.equal(missingAmoSymbol.statusCode, 400);
    assert.match(missingAmoSymbol.json().error, /tradingSymbol/);

    assert.equal(cancelCalls, 0);
  });

  it("cancels an order successfully and forwards parameters", async () => {
    let cancelledSession: AuthenticatedSession | undefined;
    let cancelledInput: unknown;
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return { ...authenticatedSession, serverId: "server-id" };
        },
        async cancelOrder(session, input) {
          cancelledSession = session;
          cancelledInput = input;
          return { stat: "Ok", nOrdNo: "2105199703091997", stCode: 200 };
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const response = await app.inject({
      method: "POST",
      url: "/api/orders/cancel",
      payload: {
        on: "2105199703091997",
        amo: "NO",
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { stat: "Ok", nOrdNo: "2105199703091997", stCode: 200 });
    assert.deepEqual(cancelledSession, { ...authenticatedSession, serverId: "server-id" });
    assert.deepEqual(cancelledInput, {
      orderNumber: "2105199703091997",
      amo: "NO",
    });
  });

  it("cancels an AMO order with tradingSymbol", async () => {
    let cancelledInput: unknown;
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async cancelOrder(_session, input) {
          cancelledInput = input;
          return { stat: "Ok", nOrdNo: "2105199703091997", stCode: 200 };
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const response = await app.inject({
      method: "POST",
      url: "/api/orders/cancel",
      payload: {
        orderNumber: "2105199703091997",
        amo: "YES",
        tradingSymbol: "TCS-EQ",
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(cancelledInput, {
      orderNumber: "2105199703091997",
      amo: "YES",
      tradingSymbol: "TCS-EQ",
    });
  });

  it("requires authentication before requesting historical data", async () => {
    const app = buildApp({ config });
    apps.push(app);

    const response = await app.inject({
      method: "GET",
      url: "/api/market-data/historical?neoSymbol=nse_cm|1333&fromDate=2026-08-20&toDate=2026-09-01&interval=10min",
    });

    assert.equal(response.statusCode, 401);
    assert.deepEqual(response.json(), {
      error: "Authenticate with Kotak Neo before requesting historical data",
    });
  });

  it("returns 503 when historical data API is unconfigured", async () => {
    const { historicalDataPath: _path, ...kotakWithoutHistorical } = config.kotakNeo;
    const customConfig = { ...config, kotakNeo: kotakWithoutHistorical };

    const app = buildApp({
      config: customConfig as any,
      authClient: {
        async login() {
          return authenticatedSession;
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });
    const response = await app.inject({
      method: "GET",
      url: "/api/market-data/historical?neoSymbol=nse_cm|1333&fromDate=2026-08-20&toDate=2026-09-01&interval=10min",
    });

    assert.equal(response.statusCode, 503);
    assert.match(response.json().error, /Kotak Neo historical data API is not configured/);
  });

  it("successfully fetches static Nifty 50 historical candle data for the last 2 days with 10min interval", async () => {
    let capturedInput: unknown;
    const expectedResponse = {
      status: "success",
      interval: "10min",
      data: {
        candles: [
          ["2026-08-20T09:15:00+0530", 12009.9, 12019.35, 12001.25, 12001.5, 163275, 13667775],
        ],
      },
    };

    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async getHistoricalData(_session, input) {
          capturedInput = input;
          return expectedResponse;
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });

    const response = await app.inject({
      method: "GET",
      url: "/api/market-data/historical",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), expectedResponse);
    assert.equal((capturedInput as any).neoSymbol, "nse_cm|26000");
    assert.equal((capturedInput as any).interval, "10min");
    assert.equal(typeof (capturedInput as any).fromDate, "string");
    assert.equal(typeof (capturedInput as any).toDate, "string");
  });

  it("supports compact request with just symbol and defaults dates and interval", async () => {
    let capturedInput: unknown;
    const expectedResponse = {
      status: "success",
      interval: "10min",
      data: { candles: [] },
    };

    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async getHistoricalData(_session, input) {
          capturedInput = input;
          return expectedResponse;
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });

    const response = await app.inject({
      method: "GET",
      url: "/api/market-data/historical?symbol=Nifty%2050",
    });

    assert.equal(response.statusCode, 200);
    assert.equal((capturedInput as any).neoSymbol, "nse_cm|26000");
    assert.equal((capturedInput as any).interval, "10min");
    assert.equal(typeof (capturedInput as any).fromDate, "string");
    assert.equal(typeof (capturedInput as any).toDate, "string");
  });

  it("uses the requested interval when Kotak omits it from the historical response", async () => {
    const app = buildApp({
      config,
      authClient: {
        async login() {
          return authenticatedSession;
        },
        async getHistoricalData() {
          return {
            status: "success",
            data: { candles: [] },
          };
        },
      },
    });
    apps.push(app);

    await app.inject({ method: "POST", url: "/api/auth/login", payload: { totp: "123456" } });

    const response = await app.inject({
      method: "GET",
      url: "/api/market-data/historical?interval=5min",
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().interval, "5min");
  });
});
