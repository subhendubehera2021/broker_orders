import Fastify, { LogController, type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { AppConfig } from "./config.js";
import { openapiOptions } from "./openapi.js";
import { KotakNeoClient } from "./kotak-neo/client.js";
import {
  registerBharatiKotakNeoRoutes,
  type BharatiKotakNeoRouteClient,
} from "./kotak-neo/bharati-routes.js";
import {
  registerKotakNeoRoutes,
  type KotakNeoRouteClient,
} from "./kotak-neo/routes.js";
import { PaytmMoneyClient } from "./paytm-money/client.js";
import {
  registerPaytmMoneyRoutes,
  type PaytmMoneyRouteClient,
} from "./paytm-money/routes.js";
import { DeltaExchangeDemoClient } from "./delta-exchange-demo/client.js";
import {
  registerDeltaExchangeDemoRoutes,
  type DeltaExchangeDemoRouteClient,
} from "./delta-exchange-demo/routes.js";
import { DeltaExchangeProdClient } from "./delta-exchange-prod/client.js";
import {
  registerDeltaExchangeProdRoutes,
  type DeltaExchangeProdRouteClient,
} from "./delta-exchange-prod/routes.js";
import { renderLoginPage } from "./login-page.js";
import { renderBharatiOrdersPage } from "./kotak-neo/bharati-orders-page.js";
import { FyersClient } from "./fyers/client.js";
import { renderFyersPage } from "./fyers/login-page.js";
import {
  registerFyersRoutes,
  type FyersRouteClient,
} from "./fyers/routes.js";
import { SahiClient } from "./sahi/client.js";
import { registerSahiRoutes, type SahiRouteClient } from "./sahi/routes.js";
import {
  RUNTIME_STATUS_APIS,
  renderRuntimeStatusPage,
} from "./runtime-status-page.js";

interface AppOptions {
  config: AppConfig;
  authClient?: KotakNeoRouteClient;
  bharatiKotakNeoClient?: BharatiKotakNeoRouteClient;
  paytmMoneyClient?: PaytmMoneyRouteClient;
  deltaExchangeDemoClient?: DeltaExchangeDemoRouteClient;
  deltaExchangeProdClient?: DeltaExchangeProdRouteClient;
  fyersClient?: FyersRouteClient;
  fyersTvHistoricalClient?: FyersRouteClient;
  pfyersClient?: FyersRouteClient;
  sahiClient?: SahiRouteClient;
  optionChainCsvLoader?: () => Promise<string>;
  runtimeStatusFetch?: typeof fetch;
}

export function buildApp({
  config,
  authClient,
  bharatiKotakNeoClient,
  paytmMoneyClient,
  deltaExchangeDemoClient,
  deltaExchangeProdClient,
  fyersClient,
  fyersTvHistoricalClient,
  pfyersClient,
  sahiClient,
  optionChainCsvLoader,
  runtimeStatusFetch = fetch,
}: AppOptions): FastifyInstance {
  const app = Fastify({
    bodyLimit: 1024,
    logger: true,
    logController: new LogController({ disableRequestLogging: true }),
  });
  app.register(cors, {
    origin: [
      /^https:\/\/tv\.brinto\.in$/,
      /^https:\/\/trade\.brinto\.in$/,
      /^https?:\/\/localhost(?::\d+)?$/,
      /^https?:\/\/127\.0\.0\.1(?::\d+)?$/,
      /^https?:\/\/\[::1\](?::\d+)?$/,
    ],
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "x-api-key", "Authorization"],
  });

  const kotakClient =
    authClient ??
    (config.kotakNeo.consumerKey
      ? new KotakNeoClient(
          {
            ...config.kotakNeo,
            consumerKey: config.kotakNeo.consumerKey,
          },
          fetch,
          undefined,
          config.kotakNeo.logKotakLoginResponses
            ? (stage, response) => {
                app.log.info(
                  { stage, response },
                  "Kotak Neo login response (sensitive fields redacted)",
                );
              }
            : undefined,
        )
      : undefined);

  const bharatiClient =
    bharatiKotakNeoClient ??
    (config.bharatiKotakNeo
      ? new KotakNeoClient(
          {
            ...config.kotakNeo,
            ...config.bharatiKotakNeo,
            consumerKey: config.bharatiKotakNeo.consumerKey,
            financialKey: config.bharatiKotakNeo.financialKey,
            orderBookPath:
              config.bharatiKotakNeo.orderBookPath ?? config.kotakNeo.orderBookPath,
            placeOrderPath:
              config.bharatiKotakNeo.placeOrderPath ?? config.kotakNeo.placeOrderPath,
            orderSource: config.bharatiKotakNeo.orderSource ?? config.kotakNeo.orderSource,
          },
          fetch,
          undefined,
          config.kotakNeo.logKotakLoginResponses
            ? (stage, response) => {
                app.log.info(
                  { account: "Bharati", stage, response },
                  "Bharati Kotak Neo login response (sensitive fields redacted)",
                );
              }
            : undefined,
        )
      : undefined);

  const paytmClient =
    paytmMoneyClient ??
    (config.paytmMoney ? new PaytmMoneyClient(config.paytmMoney) : undefined);

  const deltaDemoClient =
    deltaExchangeDemoClient ??
    (config.deltaDemo ? new DeltaExchangeDemoClient(config.deltaDemo) : undefined);

  const deltaProdClient =
    deltaExchangeProdClient ??
    (config.deltaProd ? new DeltaExchangeProdClient(config.deltaProd) : undefined);

  const configuredFyersClient =
    fyersClient ?? (config.fyers ? new FyersClient(config.fyers) : undefined);
  const configuredFyersTvHistoricalClient =
    fyersTvHistoricalClient ??
    (config.fyersTvHistorical ? new FyersClient(config.fyersTvHistorical) : undefined);
  const configuredPFyersClient =
    pfyersClient ??
    (config.pfyers
      ? new FyersClient({ ...config.pfyers, tokenRequestAppId: true })
      : undefined);
  const configuredSahiClient =
    sahiClient ?? (config.sahi ? new SahiClient(config.sahi) : undefined);

  app.get("/", async (_request, reply) => {
    return reply
      .header("Cache-Control", "no-store")
      .type("text/html; charset=utf-8")
      .send(renderLoginPage(config.kotakNeo));
  });

  if (config.bharatiKotakNeo) {
    app.get("/bharati", async (_request, reply) => {
      return reply
        .header("Cache-Control", "no-store")
        .type("text/html; charset=utf-8")
        .send(
          renderLoginPage(config.bharatiKotakNeo!, {
            accountName: "Bharati · Kotak Neo",
            apiBasePath: "/api/bharati/kotak-neo",
            orderHistoryHref: "/bharati/orders",
          }),
        );
    });
    app.get("/bharati/orders", async (_request, reply) => {
      return reply
        .header("Cache-Control", "no-store")
        .header("Referrer-Policy", "no-referrer")
        .type("text/html; charset=utf-8")
        .send(renderBharatiOrdersPage());
    });
  }

  app.get("/runtime-status", async (_request, reply) => {
    return reply
      .header("Cache-Control", "no-store")
      .type("text/html; charset=utf-8")
      .send(renderRuntimeStatusPage());
  });

  app.get("/fyers", async (_request, reply) => {
    return reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .type("text/html; charset=utf-8")
      .send(renderFyersPage());
  });

  app.get("/fyers/tv-historical", async (_request, reply) => {
    return reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .type("text/html; charset=utf-8")
      .send(
        renderFyersPage({
          apiBasePath: "/api/fyers/tv-historical/auth",
          pagePath: "/fyers/tv-historical",
          heading: "Fyers · TV Historical Data",
          description:
            "Connect the separate Fyers account used for TV Historical Data. The app secret remains server-side; this browser session displays its access token.",
        }),
      );
  });

  app.get("/pfyers", async (_request, reply) => {
    return reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .type("text/html; charset=utf-8")
      .send(
        renderFyersPage({
          apiBasePath: "/api/pfyers/auth",
          pagePath: "/pfyers",
          heading: "PFyers login",
          description:
            "Connect the separate PFyers account. The app secret remains server-side; this browser session displays its access token.",
        }),
      );
  });

  app.register(async (api) => {
    await api.register(swagger, openapiOptions);
    await api.register(swaggerUi, {
      routePrefix: "/docs",
    });

    api.get(
      "/health",
      {
        schema: {
          tags: ["Health"],
          summary: "Check service health",
          response: {
            200: {
              type: "object",
              required: ["status"],
              properties: { status: { type: "string", const: "ok" } },
            },
          },
        },
      },
      async () => ({ status: "ok" }),
    );

    api.get("/api/runtime/statuses", async (_request, reply) => {
      const statuses = await Promise.all(
        RUNTIME_STATUS_APIS.map(async (service) => {
          try {
            const response = await runtimeStatusFetch(service.url, {
              headers: { Accept: "application/json" },
              signal: AbortSignal.timeout(5_000),
            });
            if (!response.ok) {
              return {
                ...service,
                available: false,
                error: `HTTP ${response.status}`,
              };
            }

            const status: unknown = await response.json();
            if (typeof status !== "object" || status === null || Array.isArray(status)) {
              return { ...service, available: false, error: "Invalid status response" };
            }
            return { ...service, available: true, status };
          } catch (error) {
            const message =
              error instanceof Error && error.name === "TimeoutError"
                ? "Request timed out"
                : error instanceof SyntaxError
                  ? "Invalid JSON response"
                  : "Request failed";
            return { ...service, available: false, error: message };
          }
        }),
      );
      return reply.header("Cache-Control", "no-store").send({ statuses });
    });

    registerKotakNeoRoutes(api, {
      config,
      authClient: kotakClient,
      ...(optionChainCsvLoader ? { optionChainCsvLoader } : {}),
    });
    if (config.bharatiKotakNeo) {
      registerBharatiKotakNeoRoutes(api, {
        config,
        accountConfig: config.bharatiKotakNeo,
        client: bharatiClient,
      });
    }
    registerPaytmMoneyRoutes(api, { config, paytmMoneyClient: paytmClient });
    registerFyersRoutes(api, {
      ...(config.fyers ? { config: config.fyers } : {}),
      ...(configuredFyersClient ? { client: configuredFyersClient } : {}),
    });
    registerFyersRoutes(api, {
      ...(config.fyersTvHistorical ? { config: config.fyersTvHistorical } : {}),
      ...(configuredFyersTvHistoricalClient
        ? { client: configuredFyersTvHistoricalClient }
        : {}),
      routeBase: "/api/fyers/tv-historical/auth",
      pagePath: "/fyers/tv-historical",
      cookiePrefix: "fyers_tv_historical",
      swaggerTag: "Fyers TV Historical Data",
      includeAppIdInSession: true,
    });
    registerFyersRoutes(api, {
      ...(config.pfyers ? { config: config.pfyers } : {}),
      ...(configuredPFyersClient ? { client: configuredPFyersClient } : {}),
      routeBase: "/api/pfyers/auth",
      pagePath: "/pfyers",
      cookiePrefix: "pfyers",
      swaggerTag: "PFyers",
    });
    registerSahiRoutes(api, {
      config,
      ...(configuredSahiClient ? { client: configuredSahiClient } : {}),
    });
    registerDeltaExchangeDemoRoutes(api, { config, client: deltaDemoClient });
    registerDeltaExchangeProdRoutes(api, { config, client: deltaProdClient });
  });

  return app;
}
