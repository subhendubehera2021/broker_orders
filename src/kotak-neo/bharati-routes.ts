import type { FastifyInstance } from "fastify";
import type { AppConfig, KotakNeoAccountConfig } from "../config.js";
import { errorResponseSchema, validateApiKey } from "../http-utils.js";
import {
  KotakNeoError,
  type AuthenticatedSession,
  type CancelOrderInput,
  type ModifyOrderInput,
  type PlaceNiftyOptionOrderInput,
} from "./client.js";
import { isAfterMarketHours } from "./market-hours.js";
import type { NiftyOptionOrderBody } from "./routes.js";

interface BharatiLoginInput {
  mobileNumber: string;
  ucc: string;
  mpin: string;
  totp: string;
}

export interface BharatiKotakNeoRouteClient {
  login(input: BharatiLoginInput): Promise<AuthenticatedSession>;
  getOrderBook?(session: AuthenticatedSession): Promise<unknown>;
  cancelOrder?(session: AuthenticatedSession, input: CancelOrderInput): Promise<unknown>;
  modifyOrder?(session: AuthenticatedSession, input: ModifyOrderInput): Promise<unknown>;
  placeNiftyOptionOrder?(
    session: AuthenticatedSession,
    input: PlaceNiftyOptionOrderInput,
  ): Promise<unknown>;
}

export interface BharatiKotakNeoRoutesOptions {
  config: AppConfig;
  accountConfig: KotakNeoAccountConfig;
  client?: BharatiKotakNeoRouteClient;
}

type BharatiOrderBody = Omit<NiftyOptionOrderBody, "expiry"> & {
  instrumentToken?: string;
};

export function registerBharatiKotakNeoRoutes(
  api: FastifyInstance,
  {
    config,
    accountConfig,
    client,
  }: BharatiKotakNeoRoutesOptions,
): void {
  let session: AuthenticatedSession | undefined;

  api.get("/api/bharati/kotak-neo/auth/session", async () => ({
    authenticated: Boolean(session),
    orderReady: Boolean(session),
  }));

  api.post<{ Body: { totp: string } }>(
    "/api/bharati/kotak-neo/auth/login",
    {
      schema: {
        tags: ["Bharati Kotak Neo"],
        summary: "Authenticate the Bharati Kotak Neo account",
        body: {
          type: "object",
          required: ["totp"],
          additionalProperties: false,
          properties: { totp: { type: "string", pattern: "^\\d{6}$" } },
        },
        response: {
          200: {
            type: "object",
            required: ["authenticated"],
            properties: { authenticated: { type: "boolean", const: true } },
          },
          401: errorResponseSchema,
          429: errorResponseSchema,
          502: errorResponseSchema,
          503: errorResponseSchema,
          504: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!client) {
        return reply.code(503).send({ error: "Bharati Kotak Neo login is not configured" });
      }
      session = undefined;
      try {
        session = await client.login({
          mobileNumber: accountConfig.mobileNumber,
          ucc: accountConfig.ucc,
          mpin: accountConfig.mpin,
          totp: request.body.totp,
        });
        return { authenticated: true };
      } catch (error) {
        const statusCode = authenticationErrorStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Bharati Kotak Neo authentication failed",
        );
        return reply.code(statusCode).send({
          error: "Bharati Kotak Neo authentication could not be completed",
        });
      }
    },
  );

  api.post("/api/bharati/kotak-neo/auth/logout", async () => {
    session = undefined;
    return { authenticated: false };
  });

  api.get(
    "/api/bharati/kotak-neo/auth/session-details",
    {
      schema: {
        tags: ["Bharati Kotak Neo"],
        summary: "Get Bharati Kotak Neo authentication session details",
        description:
          "Returns Bharati's stored Kotak Neo session and the configured NEO_MARKET_TOKEN. Requires this app's x-api-key header; treat the response as highly sensitive.",
        headers: {
          type: "object",
          properties: { "x-api-key": { type: "string" } },
        },
        security: [{ AppApiKey: [] }],
        response: {
          200: {
            type: "object",
            required: ["authenticated", "session", "NEO_MARKET_TOKEN"],
            properties: {
              authenticated: { type: "boolean", const: true },
              NEO_MARKET_TOKEN: {
                type: "string",
                description: "Sensitive Kotak Neo market-data token from the environment.",
              },
              session: {
                type: "object",
                required: ["sid", "tradeToken"],
                properties: {
                  sid: { type: "string" },
                  tradeToken: { type: "string", description: "Sensitive Kotak Neo trade token." },
                  baseUrl: { type: "string" },
                  feedUrl: { type: "string" },
                  user: { type: "string" },
                  rid: { type: "string" },
                  serverId: { type: "string" },
                },
              },
            },
          },
          401: errorResponseSchema,
          404: errorResponseSchema,
          503: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const apiKeyHeader = request.headers["x-api-key"];
      const providedKey = typeof apiKeyHeader === "string" ? apiKeyHeader.trim() : undefined;
      if (!providedKey || !validateApiKey(providedKey, config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!session) {
        return reply.code(404).send({ error: "No active Bharati Kotak Neo session found" });
      }
      if (!config.neoMarketToken) {
        return reply.code(503).send({ error: "NEO_MARKET_TOKEN is not configured" });
      }
      return {
        authenticated: true,
        session,
        NEO_MARKET_TOKEN: config.neoMarketToken,
      };
    },
  );

  api.get(
    "/api/bharati/kotak-neo/orders",
    {
      schema: {
        tags: ["Bharati Kotak Neo Orders"],
        summary: "Get Bharati's Kotak Neo order book",
        description:
          "Retrieves the order book from the active Bharati Kotak Neo session. Requires this app's x-api-key header.",
        headers: {
          type: "object",
          properties: { "x-api-key": { type: "string" } },
        },
        security: [{ AppApiKey: [] }],
        response: {
          200: { type: "object", additionalProperties: true },
          400: errorResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
          429: errorResponseSchema,
          502: errorResponseSchema,
          503: errorResponseSchema,
          504: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const apiKeyHeader = request.headers["x-api-key"];
      const providedKey = typeof apiKeyHeader === "string" ? apiKeyHeader.trim() : undefined;
      if (!providedKey || !validateApiKey(providedKey, config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!session) {
        return reply.code(401).send({
          error: "Authenticate the Bharati Kotak Neo account before viewing order history",
        });
      }
      const orderBookPath = accountConfig.orderBookPath ?? config.kotakNeo.orderBookPath;
      if (!client?.getOrderBook || !orderBookPath) {
        return reply.code(503).send({
          error:
            "Bharati Kotak Neo order book API is not configured; set KOTAK_NEO_ORDER_BOOK_PATH or BHARATI_KOTAK_NEO_ORDER_BOOK_PATH",
        });
      }

      try {
        return await client.getOrderBook(session);
      } catch (error) {
        const statusCode = orderRequestStatus(error);
        request.log.error(
          {
            statusCode,
            errorName: error instanceof Error ? error.name : "UnknownError",
            ...(error instanceof KotakNeoError ? { errorMessage: error.message } : {}),
          },
          "Bharati Kotak Neo order book request failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof KotakNeoError
              ? error.message
              : "Bharati Kotak Neo order book could not be retrieved",
        });
      }
    },
  );

  api.post<{ Body: CancelOrderInput }>(
    "/api/bharati/kotak-neo/orders/cancel",
    {
      schema: {
        tags: ["Bharati Kotak Neo Orders"],
        summary: "Cancel a Bharati Kotak Neo order",
        description:
          "Cancels an order in Bharati's Kotak Neo account. Requires an active Bharati session and this app's x-api-key.",
        headers: { type: "object", properties: { "x-api-key": { type: "string" } } },
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["orderNumber"],
          additionalProperties: false,
          properties: {
            orderNumber: { type: "string", minLength: 1, maxLength: 64 },
            amo: { type: "string", enum: ["YES", "NO"], default: "NO" },
            tradingSymbol: { type: "string", minLength: 1, maxLength: 64 },
          },
        },
        response: {
          200: { type: "object", additionalProperties: true },
          400: errorResponseSchema,
          401: errorResponseSchema,
          429: errorResponseSchema,
          502: errorResponseSchema,
          503: errorResponseSchema,
          504: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const apiKeyHeader = request.headers["x-api-key"];
      const providedKey = typeof apiKeyHeader === "string" ? apiKeyHeader.trim() : undefined;
      if (!providedKey || !validateApiKey(providedKey, config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!session) {
        return reply.code(401).send({
          error: "Authenticate the Bharati Kotak Neo account before cancelling an order",
        });
      }
      if (!client?.cancelOrder || !config.kotakNeo.cancelOrderPath) {
        return reply.code(503).send({
          error:
            "Bharati Kotak Neo cancel API is not configured; set KOTAK_NEO_CANCEL_ORDER_PATH",
        });
      }
      const { orderNumber, amo = "NO", tradingSymbol } = request.body;
      if (amo === "YES" && !tradingSymbol?.trim()) {
        return reply.code(400).send({
          error: "tradingSymbol is required when cancelling an After Market Order (AMO)",
        });
      }
      try {
        const result = await client.cancelOrder(session, {
          orderNumber: orderNumber.trim(),
          amo,
          ...(tradingSymbol?.trim() ? { tradingSymbol: tradingSymbol.trim() } : {}),
        });
        request.log.info({ orderNumber, brokerResponse: result }, "Bharati Kotak Neo order cancelled");
        return result;
      } catch (error) {
        const statusCode = orderRequestStatus(error);
        request.log.error(
          {
            statusCode,
            errorName: error instanceof Error ? error.name : "UnknownError",
            ...(error instanceof KotakNeoError ? { errorMessage: error.message } : {}),
          },
          "Bharati Kotak Neo order cancellation failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof KotakNeoError
              ? error.message
              : "Bharati Kotak Neo order cancellation failed",
        });
      }
    },
  );

  api.post<{ Body: ModifyOrderInput }>(
    "/api/bharati/kotak-neo/orders/modify",
    {
      schema: {
        tags: ["Bharati Kotak Neo Orders"],
        summary: "Modify a Bharati Kotak Neo order",
        description:
          "Modifies an existing order in Bharati's Kotak Neo account. Supply the original order fields plus the changed values. Kotak Neo decides whether the order can be modified. Requires an active Bharati session and this app's x-api-key.",
        headers: { type: "object", properties: { "x-api-key": { type: "string" } } },
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: [
            "orderNumber",
            "exchangeSegment",
            "tradingSymbol",
            "transactionType",
            "quantity",
            "product",
            "orderType",
            "price",
            "validity",
          ],
          additionalProperties: false,
          properties: {
            orderNumber: { type: "string", minLength: 1, maxLength: 64 },
            exchangeSegment: {
              type: "string",
              enum: ["nse_cm", "nse_fo", "bse_cm", "bse_fo", "cde_fo"],
            },
            tradingSymbol: { type: "string", minLength: 1, maxLength: 64 },
            transactionType: { type: "string", enum: ["B", "S"] },
            quantity: { type: "string", pattern: "^[1-9]\\d{0,7}$" },
            product: { type: "string", enum: ["NRML", "MIS", "CNC", "CO", "BO"] },
            orderType: { type: "string", enum: ["L", "MKT", "SL", "SL-M"] },
            price: { type: "string", pattern: "^\\d+(\\.\\d{1,4})?$" },
            validity: { type: "string", enum: ["DAY", "IOC"] },
            instrumentToken: { type: "string", pattern: "^\\d{1,32}$" },
            filledQuantity: { type: "string", pattern: "^\\d{1,8}$" },
            marketProtection: { type: "string", pattern: "^\\d+(\\.\\d{1,2})?$" },
            dateDays: { type: "string", maxLength: 16 },
            disclosedQuantity: { type: "string", pattern: "^\\d{1,8}$" },
            triggerPrice: { type: "string", pattern: "^\\d+(\\.\\d{1,4})?$" },
          },
        },
        response: {
          200: { type: "object", additionalProperties: true },
          400: errorResponseSchema,
          401: errorResponseSchema,
          429: errorResponseSchema,
          502: errorResponseSchema,
          503: errorResponseSchema,
          504: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const apiKeyHeader = request.headers["x-api-key"];
      const providedKey = typeof apiKeyHeader === "string" ? apiKeyHeader.trim() : undefined;
      if (!providedKey || !validateApiKey(providedKey, config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!session) {
        return reply.code(401).send({
          error: "Authenticate the Bharati Kotak Neo account before modifying an order",
        });
      }
      if (!client?.modifyOrder || !config.kotakNeo.modifyOrderPath) {
        return reply.code(503).send({
          error:
            "Bharati Kotak Neo modify API is not configured; set KOTAK_NEO_MODIFY_ORDER_PATH",
        });
      }
      try {
        const result = await client.modifyOrder(session, request.body);
        request.log.info(
          { orderNumber: request.body.orderNumber, brokerResponse: result },
          "Bharati Kotak Neo order modified",
        );
        return result;
      } catch (error) {
        const statusCode = orderRequestStatus(error);
        request.log.error(
          {
            statusCode,
            errorName: error instanceof Error ? error.name : "UnknownError",
            ...(error instanceof KotakNeoError ? { errorMessage: error.message } : {}),
          },
          "Bharati Kotak Neo order modification failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof KotakNeoError
              ? error.message
              : "Bharati Kotak Neo order modification failed",
        });
      }
    },
  );

  api.post<{ Body: BharatiOrderBody }>(
    "/api/bharati/kotak-neo/options/nifty/order",
    {
      schema: {
        tags: ["Bharati Kotak Neo Orders"],
        summary: "Place a live NIFTY option order for Bharati",
        description:
          "Forwards the supplied trading symbol to Kotak Neo using Bharati's separate session. The caller is responsible for contract validation. Requires this app's x-api-key header.",
        headers: {
          type: "object",
          properties: { "x-api-key": { type: "string" } },
        },
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: [
            "tradingSymbol",
            "transactionType",
            "quantity",
            "product",
            "orderType",
            "price",
            "validity",
          ],
          additionalProperties: false,
          properties: {
            tradingSymbol: { type: "string", minLength: 1, maxLength: 64 },
            instrumentToken: { type: "string", pattern: "^\\d{1,32}$" },
            transactionType: { type: "string", enum: ["B", "S"] },
            quantity: { type: "string", pattern: "^[1-9]\\d{0,7}$" },
            product: { type: "string", enum: ["NRML", "MIS", "CNC", "CO", "BO", "MTF"] },
            orderType: { type: "string", enum: ["L", "MKT", "SL", "SL-M"] },
            price: { type: "string", pattern: "^\\d+(\\.\\d{1,4})?$" },
            validity: { type: "string", enum: ["DAY", "IOC"] },
            amo: {
              type: "string",
              enum: ["YES", "NO"],
              description: "Defaults to YES outside Indian market hours, otherwise NO.",
            },
            disclosedQuantity: { type: "string", pattern: "^\\d{1,8}$" },
            marketProtection: { type: "string", pattern: "^\\d+(\\.\\d{1,2})?$" },
            triggerPrice: { type: "string", pattern: "^\\d+(\\.\\d{1,4})?$" },
            tag: { type: "string", minLength: 1, maxLength: 20 },
            squareOffType: { type: "string", enum: ["Absolute", "Ticks"] },
            stopLossType: { type: "string", enum: ["Absolute", "Ticks"] },
            stopLossValue: { type: "string", pattern: "^\\d+(\\.\\d{1,4})?$" },
            squareOffValue: { type: "string", pattern: "^\\d+(\\.\\d{1,4})?$" },
            trailingStopLoss: { type: "string", enum: ["Y", "N"] },
            trailingSlValue: { type: "string", pattern: "^\\d+(\\.\\d{1,4})?$" },
            lastTradedPrice: { type: "string", pattern: "^\\d+(\\.\\d{1,4})?$" },
          },
        },
        response: {
          200: { type: "object", additionalProperties: true },
          400: errorResponseSchema,
          401: errorResponseSchema,
          429: errorResponseSchema,
          502: errorResponseSchema,
          503: errorResponseSchema,
          504: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const apiKeyHeader = request.headers["x-api-key"];
      const providedKey = typeof apiKeyHeader === "string" ? apiKeyHeader.trim() : undefined;
      if (!providedKey || !validateApiKey(providedKey, config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!session) {
        return reply.code(401).send({
          error: "Authenticate the Bharati Kotak Neo account before placing an order",
        });
      }
      if (
        !client?.placeNiftyOptionOrder ||
        !(accountConfig.placeOrderPath ?? config.kotakNeo.placeOrderPath) ||
        !(accountConfig.orderSource ?? config.kotakNeo.orderSource)
      ) {
        return reply.code(503).send({
          error: "Bharati Kotak Neo order API is not configured",
        });
      }

      const body = request.body;
      const amo = body.amo ?? (isAfterMarketHours() ? "YES" : "NO");
      request.log.info(
        { payload: body, effectiveAmo: amo },
        "Bharati Kotak Neo order placement request received",
      );
      const isMarketOrder = body.orderType === "MKT" || body.orderType === "SL-M";
      const isStopOrder = body.orderType === "SL" || body.orderType === "SL-M";
      const isCoverOrder = body.product === "CO";
      if (
        isMarketOrder !== (Number(body.price) === 0) ||
        (!isMarketOrder && Number(body.price) <= 0) ||
        (isStopOrder || isCoverOrder) !==
          (body.triggerPrice !== undefined && Number(body.triggerPrice) > 0)
      ) {
        return reply.code(400).send({
          error: "Price and trigger price do not match the order type and product",
        });
      }
      if (body.product === "CNC" || body.product === "MTF") {
        return reply.code(400).send({
          error: `${body.product} is not supported for NIFTY F&O contracts; use MIS, NRML, CO, or BO`,
        });
      }
      if (
        body.product === "BO" &&
        (!body.instrumentToken ||
          !body.squareOffType ||
          !body.stopLossType ||
          !body.stopLossValue ||
          Number(body.stopLossValue) <= 0 ||
          !body.squareOffValue ||
          Number(body.squareOffValue) <= 0 ||
          !body.trailingStopLoss ||
          body.trailingSlValue === undefined ||
          (body.trailingStopLoss === "Y" && Number(body.trailingSlValue) <= 0))
      ) {
        return reply.code(400).send({
          error:
            "Bracket orders require an instrument token, positive square-off and stop-loss values, and trailing settings",
        });
      }
      const invalidStopLimitPrice =
        body.orderType === "SL" &&
        (body.transactionType === "B"
          ? Number(body.price) < Number(body.triggerPrice)
          : Number(body.price) > Number(body.triggerPrice));
      if (invalidStopLimitPrice) {
        return reply.code(400).send({
          error:
            body.transactionType === "B"
              ? "BUY stop-limit price must be greater than or equal to its trigger price"
              : "SELL stop-limit price must be less than or equal to its trigger price",
        });
      }
      if (body.disclosedQuantity && Number(body.disclosedQuantity) > Number(body.quantity)) {
        return reply.code(400).send({ error: "Disclosed quantity cannot exceed order quantity" });
      }

      let brokerRequestStarted = false;
      try {
        brokerRequestStarted = true;
        const brokerResponse = await client.placeNiftyOptionOrder(session, {
          tradingSymbol: body.tradingSymbol,
          ...(body.instrumentToken ? { instrumentToken: body.instrumentToken } : {}),
          transactionType: body.transactionType,
          quantity: body.quantity,
          product: body.product,
          orderType: body.orderType,
          price: body.price,
          validity: body.validity,
          amo,
          disclosedQuantity: body.disclosedQuantity ?? "0",
          marketProtection: body.marketProtection ?? "0",
          triggerPrice: body.triggerPrice ?? "0",
          ...(body.tag ? { tag: body.tag } : {}),
          ...(body.squareOffType ? { squareOffType: body.squareOffType } : {}),
          ...(body.stopLossType ? { stopLossType: body.stopLossType } : {}),
          ...(body.stopLossValue ? { stopLossValue: body.stopLossValue } : {}),
          ...(body.squareOffValue ? { squareOffValue: body.squareOffValue } : {}),
          ...(body.trailingStopLoss ? { trailingStopLoss: body.trailingStopLoss } : {}),
          ...(body.trailingSlValue !== undefined ? { trailingSlValue: body.trailingSlValue } : {}),
          ...(body.lastTradedPrice ? { lastTradedPrice: body.lastTradedPrice } : {}),
        });
        request.log.info(
          { brokerResponse },
          "Bharati Kotak Neo order placement succeeded",
        );
        return brokerResponse;
      } catch (error) {
        const statusCode = orderRequestStatus(error);
        const outcomeUncertain =
          brokerRequestStarted &&
          (statusCode === 502 || statusCode === 503 || statusCode === 504);
        request.log.error(
          {
            statusCode,
            errorName: error instanceof Error ? error.name : "UnknownError",
            ...(error instanceof KotakNeoError
              ? {
                  brokerError: {
                    message: error.message,
                    statusCode: error.statusCode,
                    ...(error.upstreamCode ? { upstreamCode: error.upstreamCode } : {}),
                    ...(error.upstreamHttpStatusCode !== undefined
                      ? { upstreamHttpStatusCode: error.upstreamHttpStatusCode }
                      : {}),
                    ...(error.upstreamMessage
                      ? { upstreamMessage: error.upstreamMessage }
                      : {}),
                    ...(error.upstreamStat ? { upstreamStat: error.upstreamStat } : {}),
                  },
                }
              : {}),
          },
          "Bharati Kotak Neo order placement failed",
        );
        return reply.code(statusCode).send({
          error: outcomeUncertain
            ? "Order outcome could not be confirmed; check Bharati's Kotak Neo order book before retrying"
            : error instanceof KotakNeoError
              ? error.message
              : "Bharati NIFTY option order could not be prepared",
        });
      }
    },
  );
}

function authenticationErrorStatus(error: unknown): 401 | 429 | 502 | 503 | 504 {
  if (!(error instanceof KotakNeoError)) return 502;
  if (error.statusCode === 400 || error.statusCode === 401) return 401;
  if (error.statusCode === 429) return 429;
  if (error.statusCode === 503 || error.statusCode === 504) return error.statusCode;
  return 502;
}

function orderRequestStatus(error: unknown): 400 | 401 | 429 | 502 | 503 | 504 {
  if (!(error instanceof KotakNeoError)) return 502;
  if (error.statusCode === 400) return 400;
  if (error.statusCode === 401 || error.statusCode === 403) return 401;
  if (error.statusCode === 429) return 429;
  if (error.statusCode === 502) return 502;
  if (error.statusCode === 503) return 503;
  if (error.statusCode === 504) return 504;
  return 502;
}
