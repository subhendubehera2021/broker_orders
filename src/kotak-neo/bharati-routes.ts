import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import type { AppConfig, KotakNeoAccountConfig } from "../config.js";
import { errorResponseSchema, validateApiKey } from "../http-utils.js";
import { parseNiftyOptionContracts, type NiftyOptionContract } from "../option-chain.js";
import { KotakNeoError, type AuthenticatedSession, type PlaceNiftyOptionOrderInput } from "./client.js";
import type { NiftyOptionOrderBody } from "./routes.js";

interface BharatiLoginInput {
  mobileNumber: string;
  ucc: string;
  mpin: string;
  totp: string;
}

export interface BharatiKotakNeoRouteClient {
  login(input: BharatiLoginInput): Promise<AuthenticatedSession>;
  placeNiftyOptionOrder?(
    session: AuthenticatedSession,
    input: PlaceNiftyOptionOrderInput,
  ): Promise<unknown>;
}

export interface BharatiKotakNeoRoutesOptions {
  config: AppConfig;
  accountConfig: KotakNeoAccountConfig;
  client?: BharatiKotakNeoRouteClient;
  optionChainCsvLoader?: () => Promise<string>;
}

export function registerBharatiKotakNeoRoutes(
  api: FastifyInstance,
  {
    config,
    accountConfig,
    client,
    optionChainCsvLoader = readLocalNseFoMaster,
  }: BharatiKotakNeoRoutesOptions,
): void {
  let session: AuthenticatedSession | undefined;
  let niftyContractsLoad: Promise<NiftyOptionContract[]> | undefined;
  const getNiftyContracts = (): Promise<NiftyOptionContract[]> => {
    niftyContractsLoad ??= optionChainCsvLoader()
      .then(parseNiftyOptionContracts)
      .catch((error: unknown) => {
        niftyContractsLoad = undefined;
        throw error;
      });
    return niftyContractsLoad;
  };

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

  api.post<{ Body: NiftyOptionOrderBody }>(
    "/api/bharati/kotak-neo/options/nifty/order",
    {
      schema: {
        tags: ["Bharati Kotak Neo Orders"],
        summary: "Place a live NIFTY option order for Bharati",
        description:
          "Submits a validated live order through Bharati's separate Kotak Neo session. Requires this app's x-api-key header.",
        headers: {
          type: "object",
          properties: { "x-api-key": { type: "string" } },
        },
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: [
            "expiry",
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
            expiry: { type: "string", pattern: "^\\d{2}[A-Z]{3}\\d{4}$" },
            tradingSymbol: { type: "string", minLength: 1, maxLength: 64 },
            transactionType: { type: "string", enum: ["B", "S"] },
            quantity: { type: "string", pattern: "^[1-9]\\d{0,7}$" },
            product: { type: "string", enum: ["NRML", "MIS", "CNC", "CO", "BO", "MTF"] },
            orderType: { type: "string", enum: ["L", "MKT", "SL", "SL-M"] },
            price: { type: "string", pattern: "^\\d+(\\.\\d{1,4})?$" },
            validity: { type: "string", enum: ["DAY", "IOC"] },
            amo: { type: "string", enum: ["YES", "NO"] },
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
        (!body.squareOffType ||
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
          error: "Bracket orders require positive square-off and stop-loss values and trailing settings",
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
        const contract = (await getNiftyContracts()).find(
          ({ expiry, tradingSymbol }) =>
            expiry === body.expiry && tradingSymbol === body.tradingSymbol,
        );
        if (!contract) {
          return reply.code(400).send({
            error: "NIFTY option contract was not found for the selected expiry",
          });
        }
        const quantity = Number(body.quantity);
        const lotSize = Number(contract.lotSize);
        if (!Number.isSafeInteger(lotSize) || lotSize < 1 || quantity % lotSize !== 0) {
          return reply.code(400).send({
            error: "Order quantity must be a whole number of lots for this contract",
          });
        }
        const expiryDate = Date.parse(
          `${body.expiry.slice(0, 2)} ${body.expiry.slice(2, 5)} ${body.expiry.slice(5)} UTC`,
        );
        const today = Date.parse(`${new Date().toISOString().slice(0, 10)} UTC`);
        if (!Number.isFinite(expiryDate) || expiryDate < today) {
          return reply.code(400).send({ error: "Cannot place an order for an expired contract" });
        }

        brokerRequestStarted = true;
        return await client.placeNiftyOptionOrder(session, {
          tradingSymbol: contract.tradingSymbol,
          instrumentToken: contract.instrumentToken,
          transactionType: body.transactionType,
          quantity: body.quantity,
          product: body.product,
          orderType: body.orderType,
          price: body.price,
          validity: body.validity,
          amo: body.amo ?? "NO",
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
      } catch (error) {
        const statusCode = orderRequestStatus(error);
        const outcomeUncertain =
          brokerRequestStarted &&
          (statusCode === 502 || statusCode === 503 || statusCode === 504);
        request.log.error(
          {
            statusCode,
            errorName: error instanceof Error ? error.name : "UnknownError",
            ...(error instanceof KotakNeoError ? { errorMessage: error.message } : {}),
          },
          "Bharati Kotak Neo NIFTY option order failed",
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

async function readLocalNseFoMaster(): Promise<string> {
  try {
    return await readFile(new URL("../../src/nse_fo.csv", import.meta.url), "utf8");
  } catch {
    throw new KotakNeoError("Local NSE F&O Scrip Master file could not be read", 503);
  }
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
