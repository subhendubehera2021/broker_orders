import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AppConfig } from "../config.js";
import { errorResponseSchema, validateApiKey } from "../http-utils.js";
import {
  SahiError,
  type SahiAccessToken,
  type SahiLoginInput,
  type SahiModifyOrderInput,
  type SahiOrderInput,
} from "./client.js";

interface LoginBody {
  totp?: string;
}

interface InstrumentQuery {
  instrumentIds: string;
}

export interface SahiRouteClient {
  login(input?: SahiLoginInput): Promise<SahiAccessToken>;
  getProfile(token: string): Promise<unknown>;
  getFunds(token: string): Promise<unknown>;
  getPositions(token: string): Promise<unknown>;
  getOrderBook(token: string): Promise<unknown>;
  getLtp(token: string, instrumentIds: string): Promise<unknown>;
  getQuotes(token: string, instrumentIds: string): Promise<unknown>;
  placeOrder(token: string, order: SahiOrderInput): Promise<unknown>;
  modifyOrder(token: string, orderId: string, update: SahiModifyOrderInput): Promise<unknown>;
  cancelOrder(token: string, orderId: string): Promise<unknown>;
}

export interface SahiRoutesOptions {
  config: AppConfig;
  client?: SahiRouteClient;
}

const instrumentQuerySchema = {
  type: "object",
  required: ["instrumentIds"],
  additionalProperties: false,
  properties: {
    instrumentIds: {
      type: "string",
      minLength: 1,
      maxLength: 1000,
      pattern: "^\\d+(,\\d+)*$",
    },
  },
} as const;

const orderProperties = {
  exchange_segment: { type: "string", enum: ["NSE", "NFO", "BSE", "BFO"] },
  symbol: { type: "string", minLength: 1, maxLength: 128 },
  txn_type: { type: "string", enum: ["B", "S"] },
  qty: { type: "integer", minimum: 1 },
  order_type: { type: "string", enum: ["LMT", "MKT", "SL-LMT", "SL-MKT"] },
  product: { type: "string", enum: ["C", "I", "M", "F"] },
  validity: { type: "string", enum: ["DAY", "IOC"] },
  price: { type: "integer", minimum: 0 },
  trigger_price: { type: "integer", minimum: 1 },
  disclosed_qty: { type: "integer", minimum: 0 },
  market_protection: {
    anyOf: [
      { type: "number", const: -1 },
      { type: "number", exclusiveMinimum: 0, maximum: 100 },
    ],
  },
  variant: { type: "string", enum: ["REGULAR", "AMO"] },
} as const;

const modifyProperties = {
  qty: { type: "integer", minimum: 1 },
  order_type: { type: "string", enum: ["LMT", "MKT", "SL-LMT", "SL-MKT"] },
  validity: { type: "string", enum: ["DAY", "IOC"] },
  price: { type: "integer", minimum: 0 },
  trigger_price: { type: "integer", minimum: 1 },
  disclosed_qty: { type: "integer", minimum: 0 },
  market_protection: {
    anyOf: [
      { type: "number", const: -1 },
      { type: "number", exclusiveMinimum: 0, maximum: 100 },
    ],
  },
} as const;

export function registerSahiRoutes(
  api: FastifyInstance,
  { config, client }: SahiRoutesOptions,
): void {
  let token: SahiAccessToken | undefined;

  api.get(
    "/api/sahi/auth/session",
    {
      schema: {
        tags: ["Sahi"],
        summary: "Check Sahi authentication status",
        response: {
          200: {
            type: "object",
            required: ["authenticated"],
            properties: { authenticated: { type: "boolean" } },
          },
        },
      },
    },
    async () => ({ authenticated: Boolean(token) }),
  );

  api.post<{ Body: LoginBody }>(
    "/api/sahi/auth/login",
    {
      schema: {
        tags: ["Sahi"],
        summary: "Mint a Sahi access token",
        description:
          "Exchanges the configured Sahi API key and secret for a daily bearer token. Supply a six-digit TOTP only when using a TOTP key. The token is stored server-side.",
        headers: { type: "object", properties: { "x-api-key": { type: "string" } } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: { totp: { type: "string", pattern: "^\\d{6}$" } },
        },
        response: {
          200: {
            type: "object",
            required: ["authenticated"],
            properties: { authenticated: { type: "boolean", const: true } },
          },
          400: errorResponseSchema,
          401: errorResponseSchema,
          403: errorResponseSchema,
          429: errorResponseSchema,
          502: errorResponseSchema,
          503: errorResponseSchema,
          504: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!hasValidAppKey(request.headers["x-api-key"], config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!client || !config.sahi) {
        return reply.code(503).send({ error: "Sahi API credentials are not configured" });
      }
      token = undefined;
      try {
        token = await client.login(request.body);
        return reply.header("Cache-Control", "no-store").send({ authenticated: true });
      } catch (error) {
        return sendSahiError(request, reply, error, "Sahi authentication failed");
      }
    },
  );

  api.post(
    "/api/sahi/auth/logout",
    {
      schema: {
        tags: ["Sahi"],
        summary: "Clear Sahi authentication state",
        headers: { type: "object", properties: { "x-api-key": { type: "string" } } },
        response: {
          200: {
            type: "object",
            required: ["authenticated"],
            properties: { authenticated: { type: "boolean", const: false } },
          },
          401: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!hasValidAppKey(request.headers["x-api-key"], config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      token = undefined;
      return { authenticated: false };
    },
  );

  registerAuthenticatedGet(api, config, () => token, "/api/sahi/profile", "Read Sahi profile", () =>
    client!.getProfile(token!.accessToken),
  );
  registerAuthenticatedGet(api, config, () => token, "/api/sahi/funds", "Read Sahi funds", () =>
    client!.getFunds(token!.accessToken),
  );
  registerAuthenticatedGet(
    api,
    config,
    () => token,
    "/api/sahi/positions",
    "Read Sahi positions",
    () => client!.getPositions(token!.accessToken),
  );
  registerAuthenticatedGet(
    api,
    config,
    () => token,
    "/api/sahi/orders",
    "Read Sahi order book",
    () => client!.getOrderBook(token!.accessToken),
  );

  api.get<{ Querystring: InstrumentQuery }>(
    "/api/sahi/marketdata/ltp",
    {
      schema: {
        tags: ["Sahi"],
        summary: "Read Sahi last traded prices",
        headers: { type: "object", properties: { "x-api-key": { type: "string" } } },
        querystring: instrumentQuerySchema,
        response: { 401: errorResponseSchema, 502: errorResponseSchema, 503: errorResponseSchema },
      },
    },
    async (request, reply) => {
      if (!hasValidAppKey(request.headers["x-api-key"], config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!token) return reply.code(401).send({ error: "Authenticate with Sahi first" });
      try {
        return await client!.getLtp(token.accessToken, request.query.instrumentIds);
      } catch (error) {
        return sendSahiError(request, reply, error, "Sahi request failed");
      }
    },
  );

  api.get<{ Querystring: InstrumentQuery }>(
    "/api/sahi/marketdata/quotes",
    {
      schema: {
        tags: ["Sahi"],
        summary: "Read Sahi quotes",
        headers: { type: "object", properties: { "x-api-key": { type: "string" } } },
        querystring: instrumentQuerySchema,
        response: { 401: errorResponseSchema, 502: errorResponseSchema, 503: errorResponseSchema },
      },
    },
    async (request, reply) => {
      if (!hasValidAppKey(request.headers["x-api-key"], config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!token) return reply.code(401).send({ error: "Authenticate with Sahi first" });
      try {
        return await client!.getQuotes(token.accessToken, request.query.instrumentIds);
      } catch (error) {
        return sendSahiError(request, reply, error, "Sahi request failed");
      }
    },
  );

  api.post<{ Body: SahiOrderInput }>(
    "/api/sahi/orders",
    {
      schema: {
        tags: ["Sahi"],
        summary: "Place a live Sahi order",
        description:
          "Submits the Sahi order payload unchanged. Price and trigger_price are integer paise. Requires this service's x-api-key.",
        headers: { type: "object", properties: { "x-api-key": { type: "string" } } },
        body: {
          type: "object",
          required: [
            "exchange_segment",
            "symbol",
            "txn_type",
            "qty",
            "order_type",
            "product",
            "validity",
            "price",
          ],
          additionalProperties: false,
          properties: orderProperties,
        },
        response: {
          200: { type: "object", additionalProperties: true },
          201: { type: "object", additionalProperties: true },
          400: errorResponseSchema,
          401: errorResponseSchema,
          403: errorResponseSchema,
          422: errorResponseSchema,
          502: errorResponseSchema,
          503: errorResponseSchema,
          504: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!hasValidAppKey(request.headers["x-api-key"], config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!token) return reply.code(401).send({ error: "Authenticate with Sahi first" });
      const { order_type: orderType, price, trigger_price: triggerPrice, variant } = request.body;
      const isMarketOrder = orderType === "MKT" || orderType === "SL-MKT";
      const isStopOrder = orderType === "SL-LMT" || orderType === "SL-MKT";
      if (
        isMarketOrder !== (price === 0) ||
        isStopOrder !== (triggerPrice !== undefined && triggerPrice > 0) ||
        (variant === "AMO" && isMarketOrder)
      ) {
        return reply.code(400).send({
          error: "Price, trigger price, or variant is invalid for this order type",
        });
      }
      try {
        return reply.code(201).send(await client!.placeOrder(token.accessToken, request.body));
      } catch (error) {
        return sendSahiError(request, reply, error, "Sahi order submission failed");
      }
    },
  );

  api.put<{ Params: { orderId: string }; Body: SahiModifyOrderInput }>(
    "/api/sahi/orders/:orderId",
    {
      schema: {
        tags: ["Sahi"],
        summary: "Modify a live Sahi order",
        headers: { type: "object", properties: { "x-api-key": { type: "string" } } },
        params: {
          type: "object",
          required: ["orderId"],
          properties: { orderId: { type: "string", minLength: 1, maxLength: 128 } },
        },
        body: {
          type: "object",
          minProperties: 1,
          additionalProperties: false,
          properties: modifyProperties,
        },
        response: { 200: { type: "object", additionalProperties: true }, 401: errorResponseSchema },
      },
    },
    async (request, reply) => {
      if (!hasValidAppKey(request.headers["x-api-key"], config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!token) return reply.code(401).send({ error: "Authenticate with Sahi first" });
      try {
        return await client!.modifyOrder(token.accessToken, request.params.orderId, request.body);
      } catch (error) {
        return sendSahiError(request, reply, error, "Sahi order modification failed");
      }
    },
  );

  api.delete<{ Params: { orderId: string } }>(
    "/api/sahi/orders/:orderId",
    {
      schema: {
        tags: ["Sahi"],
        summary: "Cancel a live Sahi order",
        headers: { type: "object", properties: { "x-api-key": { type: "string" } } },
        params: {
          type: "object",
          required: ["orderId"],
          properties: { orderId: { type: "string", minLength: 1, maxLength: 128 } },
        },
        response: {
          200: {
            type: "object",
            required: ["cancelled"],
            properties: { cancelled: { type: "boolean" } },
          },
          401: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!hasValidAppKey(request.headers["x-api-key"], config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!token) return reply.code(401).send({ error: "Authenticate with Sahi first" });
      try {
        await client!.cancelOrder(token.accessToken, request.params.orderId);
        return { cancelled: true };
      } catch (error) {
        return sendSahiError(request, reply, error, "Sahi order cancellation failed");
      }
    },
  );
}

function registerAuthenticatedGet(
  api: FastifyInstance,
  config: AppConfig,
  getToken: () => SahiAccessToken | undefined,
  path: string,
  summary: string,
  getData: () => Promise<unknown>,
): void {
  api.get(
    path,
    {
      schema: {
        tags: ["Sahi"],
        summary,
        headers: { type: "object", properties: { "x-api-key": { type: "string" } } },
        response: {
          401: errorResponseSchema,
          502: errorResponseSchema,
          503: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!hasValidAppKey(request.headers["x-api-key"], config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!getToken()) return reply.code(401).send({ error: "Authenticate with Sahi first" });
      try {
        return await getData();
      } catch (error) {
        return sendSahiError(request, reply, error, "Sahi request failed");
      }
    },
  );
}

function hasValidAppKey(value: string | string[] | undefined, expected: string): boolean {
  return typeof value === "string" && validateApiKey(value.trim(), expected);
}

function sendSahiError(
  request: FastifyRequest,
  reply: FastifyReply,
  error: unknown,
  message: string,
): unknown {
  const statusCode = error instanceof SahiError ? error.statusCode : 502;
  request.log.error(
    {
      statusCode,
      upstreamCode: error instanceof SahiError ? error.upstreamCode : undefined,
      errorName: error instanceof Error ? error.name : "UnknownError",
    },
    message,
  );
  return reply.code(statusCode).send({ error: message });
}
