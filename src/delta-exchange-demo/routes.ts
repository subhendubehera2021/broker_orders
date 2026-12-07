import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config.js";
import { errorResponseSchema, validateApiKey } from "../http-utils.js";
import {
  DeltaExchangeDemoError,
  type DeltaDemoCreatePositionBracketInput,
  type DeltaDemoBracketEntryOrderInput,
  type DeltaDemoCancelOrderInput,
  type DeltaDemoCreateOrderInput,
  type DeltaDemoModifyBracketOrderInput,
  type DeltaDemoModifyOrderInput,
} from "./client.js";

const decimalString = {
  type: "string",
  pattern: "^[0-9]+(?:\\.[0-9]+)?$",
  minLength: 1,
  maxLength: 32,
};

const STOP_LOSS_BUFFER_POINTS = 10n;
const BTC_DEMO_PRODUCT_ID = 84;

const orderProperties = {
  product_id: { type: "integer", minimum: 1 },
  product_symbol: { type: "string", minLength: 1, maxLength: 64 },
  size: { type: "integer", minimum: 1 },
  side: { type: "string", enum: ["buy", "sell"] },
  order_type: { type: "string", enum: ["limit_order", "market_order"] },
  limit_price: decimalString,
  stop_order_type: { type: "string", enum: ["stop_loss_order", "take_profit_order"] },
  stop_price: decimalString,
  trail_amount: decimalString,
  stop_trigger_method: {
    type: "string",
    enum: ["mark_price", "last_traded_price", "spot_price"],
  },
  bracket_stop_trigger_method: {
    type: "string",
    enum: ["mark_price", "last_traded_price", "spot_price"],
  },
  bracket_stop_loss_limit_price: decimalString,
  bracket_stop_loss_price: decimalString,
  bracket_trail_amount: decimalString,
  bracket_take_profit_limit_price: decimalString,
  bracket_take_profit_price: decimalString,
  time_in_force: { type: "string", enum: ["gtc", "ioc"] },
  mmp: { type: "string", enum: ["disabled", "mmp1", "mmp2", "mmp3", "mmp4", "mmp5"] },
  post_only: { type: "boolean" },
  reduce_only: { type: "boolean" },
  client_order_id: { type: "string", minLength: 1, maxLength: 64 },
  cancel_orders_accepted: { type: "boolean" },
};

const orderResponseSchema = {
  type: "object",
  additionalProperties: true,
};

type StopLossPriceFields = {
  stop_price?: string;
  limit_price?: string;
  stop_limit_price?: string;
};

type BtcStopMarketOrderRequest = {
  client_order_id: string;
  side: "buy" | "sell";
  size: number;
  reduce_only: boolean;
  stop_price: string;
};

export interface DeltaExchangeDemoRouteClient {
  getOrder?(orderId: number): Promise<Record<string, unknown>>;
  placeOrder(order: DeltaDemoCreateOrderInput): Promise<Record<string, unknown>>;
  createPositionBracket(
    order: DeltaDemoCreatePositionBracketInput,
  ): Promise<Record<string, unknown>>;
  modifyBracketOrder(
    order: DeltaDemoModifyBracketOrderInput,
  ): Promise<Record<string, unknown>>;
  modifyOrder(order: DeltaDemoModifyOrderInput): Promise<Record<string, unknown>>;
  cancelOrder(order: DeltaDemoCancelOrderInput): Promise<Record<string, unknown>>;
}

const orderIdProperty = { type: "integer", minimum: 1 };
const productIdProperty = { type: "integer", minimum: 1 };
const mmpProperty = {
  type: "string",
  enum: ["disabled", "mmp1", "mmp2", "mmp3", "mmp4", "mmp5"],
};
const triggerMethodProperty = {
  type: "string",
  enum: ["mark_price", "last_traded_price", "spot_price"],
};

export function registerDeltaExchangeDemoRoutes(
  api: FastifyInstance,
  options: { config: AppConfig; client?: DeltaExchangeDemoRouteClient },
): void {
  api.post<{ Body: DeltaDemoCreateOrderInput }>(
    "/api/delta-demo/orders",
    {
      schema: {
        tags: ["Delta Exchange Demo Orders"],
        summary: "Place a Delta Exchange Demo buy or sell order",
        description:
          "Submits an order only to Delta Exchange's Demo/testnet API. Requires the app's x-api-key header; Delta credentials remain server-side.",
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["product_id", "size", "side", "order_type"],
          additionalProperties: false,
          properties: orderProperties,
          allOf: [
            {
              if: { properties: { order_type: { const: "limit_order" } }, required: ["order_type"] },
              then: { required: ["limit_price"] },
            },
            {
              if: { required: ["stop_order_type"] },
              then: { required: ["stop_price"] },
            },
          ],
        },
        response: {
          200: orderResponseSchema,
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!options.client) {
        return reply.code(503).send({ error: "Delta Exchange Demo API credentials are not configured" });
      }

      try {
        return await options.client.placeOrder(request.body);
      } catch (error) {
        const statusCode = deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Delta Exchange Demo order request failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeDemoError
              ? error.message
              : "Delta Exchange Demo order could not be submitted",
        });
      }
    },
  );

  api.post<{ Body: BtcStopMarketOrderRequest }>(
    "/api/delta-demo/orders/btc-stop-market-entry",
    {
      schema: {
        tags: ["Delta Exchange Demo Orders"],
        summary: "Place a BTC stop-market order",
        description:
          "Places a BTCUSD Demo stop-market order. Set reduce_only false to open or increase a position, or true to restrict it to reducing an existing position.",
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["client_order_id", "side", "size", "reduce_only", "stop_price"],
          additionalProperties: false,
          properties: {
            client_order_id: orderProperties.client_order_id,
            side: orderProperties.side,
            size: orderProperties.size,
            reduce_only: { type: "boolean" },
            stop_price: decimalString,
          },
        },
        response: {
          201: orderResponseSchema,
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!options.client) {
        return reply.code(503).send({ error: "Delta Exchange Demo API credentials are not configured" });
      }

      const order: DeltaDemoCreateOrderInput = {
        product_id: BTC_DEMO_PRODUCT_ID,
        client_order_id: request.body.client_order_id,
        side: request.body.side,
        size: request.body.size,
        reduce_only: request.body.reduce_only,
        order_type: "market_order",
        stop_order_type: "stop_loss_order",
        stop_price: request.body.stop_price,
        stop_trigger_method: "last_traded_price",
        time_in_force: "gtc",
      };

      try {
        const response = await options.client.placeOrder(order);
        return reply.code(201).send(response);
      } catch (error) {
        const statusCode = deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Delta Exchange Demo BTC stop-market order request failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeDemoError
              ? error.message
              : "Delta Exchange Demo BTC stop-market order could not be submitted",
        });
      }
    },
  );

  api.post<{
    Params: { orderId: string };
    Body: StopLossPriceFields & { size: number };
  }>(
    "/api/delta-demo/orders/:orderId/stop-loss",
    {
      schema: {
        tags: ["Delta Exchange Demo Orders"],
        summary: "Place a reduce-only stop-loss for an executed order",
        description:
          "Looks up the executed Demo order, verifies the requested quantity was filled, then places a reduce-only stop-limit order on the opposite side. If limit_price is omitted, a 10-point buffer is applied in the closing order's direction.",
        security: [{ AppApiKey: [] }],
        params: {
          type: "object",
          required: ["orderId"],
          additionalProperties: false,
          properties: {
            orderId: { type: "string", pattern: "^[1-9][0-9]{0,15}$" },
          },
        },
        body: {
          type: "object",
          required: ["size"],
          additionalProperties: false,
          properties: {
            size: { type: "integer", minimum: 1 },
            stop_limit_price: decimalString,
            stop_price: decimalString,
            limit_price: decimalString,
          },
          anyOf: [
            { required: ["stop_limit_price"] },
            { required: ["stop_price"] },
          ],
        },
        response: {
          201: orderResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      const stopPrice = resolveStopPrice(request.body);
      if (!stopPrice) {
        return reply.code(400).send({
          error: "Provide exactly one of stop_price or stop_limit_price",
        });
      }
      if (!options.client) {
        return reply.code(503).send({ error: "Delta Exchange Demo API credentials are not configured" });
      }
      if (!options.client.getOrder) {
        return reply.code(503).send({ error: "Delta Exchange Demo order lookup is not configured" });
      }

      const orderId = Number(request.params.orderId);
      if (!Number.isSafeInteger(orderId) || orderId < 1) {
        return reply.code(400).send({ error: "orderId must be a positive safe integer" });
      }

      let lookup: Record<string, unknown>;
      try {
        lookup = await options.client.getOrder(orderId);
      } catch (error) {
        const statusCode =
          error instanceof DeltaExchangeDemoError && error.statusCode === 404
            ? 404
            : deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError", orderId },
          "Delta Exchange Demo source order lookup failed for stop-loss",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeDemoError
              ? error.message
              : "Could not look up the executed Delta Exchange Demo order",
        });
      }

      const sourceOrder = isRecord(lookup.result) ? lookup.result : undefined;
      if (!sourceOrder) {
        request.log.error({ orderId }, "Delta order lookup returned no order result");
        return reply.code(502).send({
          error: "Delta Exchange Demo order lookup returned an invalid response",
        });
      }

      const sourceOrderSize = integerValue(sourceOrder.size);
      const sourceOrderUnfilledSize = integerValue(sourceOrder.unfilled_size);
      if (
        sourceOrderSize === undefined ||
        sourceOrderUnfilledSize === undefined ||
        sourceOrderSize < 1 ||
        sourceOrderUnfilledSize < 0 ||
        sourceOrderUnfilledSize > sourceOrderSize
      ) {
        request.log.error(
          { orderId },
          "Delta source order response did not contain valid size and unfilled_size values",
        );
        return reply.code(502).send({
          error: "Delta Exchange Demo order response did not include valid fill details",
        });
      }

      const filledSize = sourceOrderSize - sourceOrderUnfilledSize;
      if (filledSize < request.body.size) {
        return reply.code(409).send({
          error: "Requested stop-loss quantity exceeds the source order's filled quantity",
        });
      }

      const productId = integerValue(sourceOrder.product_id);
      const entrySide = sourceOrder.side;
      if (
        productId === undefined ||
        productId < 1 ||
        (entrySide !== "buy" && entrySide !== "sell")
      ) {
        request.log.error({ orderId }, "Delta source order is missing product or side details");
        return reply.code(502).send({
          error: "Delta Exchange Demo order response did not include product and side details",
        });
      }

      const closingSide = entrySide === "buy" ? "sell" : "buy";
      const limitPrice =
        request.body.limit_price ?? bufferedStopLimitPrice(stopPrice, closingSide);
      if (!limitPrice) {
        return reply.code(400).send({
          error: "The 10-point stop-loss buffer would produce a non-positive limit price",
        });
      }

      const stopLossOrder: DeltaDemoCreateOrderInput = {
        product_id: productId,
        ...(typeof sourceOrder.product_symbol === "string"
          ? { product_symbol: sourceOrder.product_symbol }
          : {}),
        size: request.body.size,
        side: closingSide,
        order_type: "limit_order",
        stop_order_type: "stop_loss_order",
        stop_price: stopPrice,
        limit_price: limitPrice,
        stop_trigger_method: "last_traded_price",
        time_in_force: "gtc",
        reduce_only: true,
      };

      try {
        const response = await options.client.placeOrder(stopLossOrder);
        return reply.code(201).send({
          ...response,
          source_order_id: orderId,
        });
      } catch (error) {
        const statusCode = deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError", orderId },
          "Delta Exchange Demo stop-loss placement failed",
        );
        return reply.code(statusCode).send({
          error:
            statusCode >= 500
              ? "Stop-loss placement outcome may be uncertain; check Delta before retrying"
              : error instanceof DeltaExchangeDemoError
                ? error.message
                : "Delta Exchange Demo stop-loss could not be submitted",
        });
      }
    },
  );

  api.put<{
    Params: { orderId: string };
    Body: StopLossPriceFields & { size?: number };
  }>(
    "/api/delta-demo/orders/:orderId/stop-loss",
    {
      schema: {
        tags: ["Delta Exchange Demo Orders"],
        summary: "Modify a standalone stop-loss order",
        description:
          "Looks up the specified reduce-only stop-loss order, then modifies its trigger and limit price. If limit_price is omitted, a 10-point buffer is applied in the stop order's direction. The order ID must be the SL order ID returned when it was placed.",
        security: [{ AppApiKey: [] }],
        params: {
          type: "object",
          required: ["orderId"],
          additionalProperties: false,
          properties: {
            orderId: { type: "string", pattern: "^[1-9][0-9]{0,15}$" },
          },
        },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            stop_limit_price: decimalString,
            stop_price: decimalString,
            limit_price: decimalString,
            size: { type: "integer", minimum: 1 },
          },
          anyOf: [
            { required: ["stop_limit_price"] },
            { required: ["stop_price"] },
          ],
        },
        response: {
          200: orderResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      const stopPrice = resolveStopPrice(request.body);
      if (!stopPrice) {
        return reply.code(400).send({
          error: "Provide exactly one of stop_price or stop_limit_price",
        });
      }
      if (!options.client) {
        return reply.code(503).send({ error: "Delta Exchange Demo API credentials are not configured" });
      }
      if (!options.client.getOrder) {
        return reply.code(503).send({ error: "Delta Exchange Demo order lookup is not configured" });
      }

      const orderId = Number(request.params.orderId);
      if (!Number.isSafeInteger(orderId) || orderId < 1) {
        return reply.code(400).send({ error: "orderId must be a positive safe integer" });
      }

      let lookup: Record<string, unknown>;
      try {
        lookup = await options.client.getOrder(orderId);
      } catch (error) {
        const statusCode =
          error instanceof DeltaExchangeDemoError && error.statusCode === 404
            ? 404
            : deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError", orderId },
          "Delta Exchange Demo stop-loss lookup failed for modification",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeDemoError
              ? error.message
              : "Could not look up the Delta Exchange Demo stop-loss order",
        });
      }

      const stopLossOrder = isRecord(lookup.result) ? lookup.result : undefined;
      if (!stopLossOrder) {
        request.log.error({ orderId }, "Delta SL lookup returned no order result");
        return reply.code(502).send({
          error: "Delta Exchange Demo order lookup returned an invalid response",
        });
      }

      const productId = integerValue(stopLossOrder.product_id);
      if (
        productId === undefined ||
        productId < 1 ||
        stopLossOrder.stop_order_type !== "stop_loss_order" ||
        stopLossOrder.reduce_only !== true ||
        (stopLossOrder.side !== "buy" && stopLossOrder.side !== "sell")
      ) {
        return reply.code(409).send({
          error: "orderId must identify a reduce-only stop-loss order",
        });
      }

      const limitPrice =
        request.body.limit_price ??
        bufferedStopLimitPrice(stopPrice, stopLossOrder.side);
      if (!limitPrice) {
        return reply.code(400).send({
          error: "The 10-point stop-loss buffer would produce a non-positive limit price",
        });
      }

      if (request.body.size !== undefined) {
        const currentSize = integerValue(stopLossOrder.size);
        const unfilledSize = integerValue(stopLossOrder.unfilled_size);
        if (
          currentSize === undefined ||
          unfilledSize === undefined ||
          unfilledSize > currentSize
        ) {
          request.log.error({ orderId }, "Delta SL response did not contain valid fill details");
          return reply.code(502).send({
            error: "Delta Exchange Demo order response did not include valid fill details",
          });
        }
        if (request.body.size < currentSize - unfilledSize) {
          return reply.code(409).send({
            error: "Requested stop-loss quantity is less than the quantity already filled",
          });
        }
      }

      const modification: DeltaDemoModifyOrderInput = {
        id: orderId,
        product_id: productId,
        ...(typeof stopLossOrder.product_symbol === "string"
          ? { product_symbol: stopLossOrder.product_symbol }
          : {}),
        stop_price: stopPrice,
        limit_price: limitPrice,
        ...(request.body.size !== undefined ? { size: request.body.size } : {}),
      };

      try {
        return await options.client.modifyOrder(modification);
      } catch (error) {
        const statusCode = deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError", orderId },
          "Delta Exchange Demo stop-loss modification failed",
        );
        return reply.code(statusCode).send({
          error:
            statusCode >= 500
              ? "Stop-loss modification outcome may be uncertain; check Delta before retrying"
              : error instanceof DeltaExchangeDemoError
                ? error.message
                : "Delta Exchange Demo stop-loss could not be modified",
        });
      }
    },
  );

  api.post<{ Body: DeltaDemoBracketEntryOrderInput }>(
    "/api/delta-demo/orders/bracket",
    {
      schema: {
        tags: ["Delta Exchange Demo Orders"],
        summary: "Place a stop-limit entry with stop-loss and take-profit brackets",
        description:
          "Places a BUY or SELL stop-limit entry with attached stop-loss and take-profit limit exits. Requires the app's x-api-key header.",
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: [
            "product_id",
            "size",
            "side",
            "order_type",
            "limit_price",
            "stop_order_type",
            "stop_price",
            "bracket_stop_loss_price",
            "bracket_stop_loss_limit_price",
            "bracket_take_profit_price",
            "bracket_take_profit_limit_price",
          ],
          additionalProperties: false,
          properties: {
            product_id: orderProperties.product_id,
            product_symbol: orderProperties.product_symbol,
            size: orderProperties.size,
            side: orderProperties.side,
            order_type: { const: "limit_order" },
            limit_price: decimalString,
            stop_order_type: { const: "stop_loss_order" },
            stop_price: decimalString,
            stop_trigger_method: triggerMethodProperty,
            bracket_stop_loss_price: decimalString,
            bracket_stop_loss_limit_price: decimalString,
            bracket_take_profit_price: decimalString,
            bracket_take_profit_limit_price: decimalString,
            bracket_trail_amount: decimalString,
            bracket_stop_trigger_method: triggerMethodProperty,
            time_in_force: orderProperties.time_in_force,
            mmp: mmpProperty,
            post_only: { type: "boolean" },
            reduce_only: { type: "boolean" },
            client_order_id: orderProperties.client_order_id,
            cancel_orders_accepted: { type: "boolean" },
          },
        },
        response: {
          200: orderResponseSchema,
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!options.client) {
        return reply.code(503).send({ error: "Delta Exchange Demo API credentials are not configured" });
      }

      try {
        return await options.client.placeOrder(request.body);
      } catch (error) {
        const statusCode = deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Delta Exchange Demo bracket entry request failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeDemoError
              ? error.message
              : "Delta Exchange Demo bracket entry could not be submitted",
        });
      }
    },
  );

  api.post<{ Body: DeltaDemoCreatePositionBracketInput }>(
    "/api/delta-demo/positions/bracket",
    {
      schema: {
        tags: ["Delta Exchange Demo Orders"],
        summary: "Attach a stop-loss and take-profit bracket to a position",
        description:
          "Creates Delta's paired stop-loss and take-profit bracket for an existing Demo position. The bracket closes the position; size is not supplied.",
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["product_id", "stop_loss_order", "take_profit_order"],
          additionalProperties: false,
          properties: {
            product_id: productIdProperty,
            product_symbol: orderProperties.product_symbol,
            stop_loss_order: {
              type: "object",
              required: ["order_type", "stop_price", "limit_price"],
              additionalProperties: false,
              properties: {
                order_type: { const: "limit_order" },
                stop_price: decimalString,
                limit_price: decimalString,
                trail_amount: decimalString,
              },
            },
            take_profit_order: {
              type: "object",
              required: ["order_type", "stop_price", "limit_price"],
              additionalProperties: false,
              properties: {
                order_type: { const: "limit_order" },
                stop_price: decimalString,
                limit_price: decimalString,
                trail_amount: decimalString,
              },
            },
            bracket_stop_trigger_method: triggerMethodProperty,
          },
        },
        response: {
          200: orderResponseSchema,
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!options.client) {
        return reply.code(503).send({ error: "Delta Exchange Demo API credentials are not configured" });
      }

      try {
        return await options.client.createPositionBracket(request.body);
      } catch (error) {
        const statusCode = deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Delta Exchange Demo position bracket request failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeDemoError
              ? error.message
              : "Delta Exchange Demo position bracket could not be submitted",
        });
      }
    },
  );

  api.put<{ Body: DeltaDemoModifyBracketOrderInput }>(
    "/api/delta-demo/orders/bracket",
    {
      schema: {
        tags: ["Delta Exchange Demo Orders"],
        summary: "Update Delta Exchange Demo bracket legs",
        description:
          "Updates the stop-loss and/or take-profit trigger and limit prices for an existing attached bracket. Requires the original order id and product_id.",
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["id", "product_id"],
          additionalProperties: false,
          properties: {
            id: orderProperties.product_id,
            product_id: orderProperties.product_id,
            product_symbol: orderProperties.product_symbol,
            bracket_stop_loss_price: decimalString,
            bracket_stop_loss_limit_price: decimalString,
            bracket_take_profit_price: decimalString,
            bracket_take_profit_limit_price: decimalString,
            bracket_trail_amount: decimalString,
            bracket_stop_trigger_method: triggerMethodProperty,
          },
          anyOf: [
            { required: ["bracket_stop_loss_price", "bracket_stop_loss_limit_price"] },
            { required: ["bracket_take_profit_price", "bracket_take_profit_limit_price"] },
          ],
          allOf: [
            {
              if: {
                anyOf: [
                  { required: ["bracket_stop_loss_price"] },
                  { required: ["bracket_stop_loss_limit_price"] },
                ],
              },
              then: {
                required: ["bracket_stop_loss_price", "bracket_stop_loss_limit_price"],
              },
            },
            {
              if: {
                anyOf: [
                  { required: ["bracket_take_profit_price"] },
                  { required: ["bracket_take_profit_limit_price"] },
                ],
              },
              then: {
                required: ["bracket_take_profit_price", "bracket_take_profit_limit_price"],
              },
            },
          ],
        },
        response: {
          200: orderResponseSchema,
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!options.client) {
        return reply.code(503).send({ error: "Delta Exchange Demo API credentials are not configured" });
      }

      try {
        return await options.client.modifyBracketOrder(request.body);
      } catch (error) {
        const statusCode = deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Delta Exchange Demo bracket stop-loss modification failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeDemoError
              ? error.message
              : "Delta Exchange Demo bracket stop-loss could not be modified",
        });
      }
    },
  );

  api.put<{ Body: DeltaDemoModifyOrderInput }>(
    "/api/delta-demo/orders",
    {
      schema: {
        tags: ["Delta Exchange Demo Orders"],
        summary: "Modify a Delta Exchange Demo order",
        description:
          "Modifies an existing Demo/testnet order by its Delta order ID. Requires the app's x-api-key header.",
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["id", "product_id"],
          additionalProperties: false,
          properties: {
            id: orderIdProperty,
            product_id: productIdProperty,
            product_symbol: { type: "string", minLength: 1, maxLength: 64 },
            limit_price: decimalString,
            size: { type: "integer", minimum: 1 },
            mmp: mmpProperty,
            post_only: { type: "boolean" },
            stop_price: decimalString,
            trail_amount: decimalString,
          },
          anyOf: [
            { required: ["limit_price"] },
            { required: ["size"] },
            { required: ["mmp"] },
            { required: ["post_only"] },
            { required: ["stop_price"] },
            { required: ["trail_amount"] },
          ],
        },
        response: {
          200: orderResponseSchema,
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!options.client) {
        return reply.code(503).send({ error: "Delta Exchange Demo API credentials are not configured" });
      }

      try {
        return await options.client.modifyOrder(request.body);
      } catch (error) {
        const statusCode = deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Delta Exchange Demo order modification failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeDemoError
              ? error.message
              : "Delta Exchange Demo order could not be modified",
        });
      }
    },
  );

  api.delete<{ Body: DeltaDemoCancelOrderInput }>(
    "/api/delta-demo/orders",
    {
      schema: {
        tags: ["Delta Exchange Demo Orders"],
        summary: "Cancel a Delta Exchange Demo order",
        description:
          "Cancels an existing Demo/testnet order by Delta order ID or client order ID. Requires the app's x-api-key header.",
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["product_id"],
          additionalProperties: false,
          properties: {
            id: orderIdProperty,
            client_order_id: { type: "string", minLength: 1, maxLength: 64 },
            product_id: productIdProperty,
          },
          anyOf: [{ required: ["id"] }, { required: ["client_order_id"] }],
        },
        response: {
          200: orderResponseSchema,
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!options.client) {
        return reply.code(503).send({ error: "Delta Exchange Demo API credentials are not configured" });
      }

      try {
        return await options.client.cancelOrder(request.body);
      } catch (error) {
        const statusCode = deltaDemoRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Delta Exchange Demo order cancellation failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeDemoError
              ? error.message
              : "Delta Exchange Demo order could not be cancelled",
        });
      }
    },
  );
}

function deltaDemoRequestStatus(error: unknown): 400 | 401 | 429 | 502 | 503 | 504 {
  if (!(error instanceof DeltaExchangeDemoError)) return 502;
  if (error.statusCode === 400) return 400;
  if (error.statusCode === 401 || error.statusCode === 403) return 502;
  if (error.statusCode === 429) return 429;
  if (error.statusCode === 503) return 503;
  if (error.statusCode === 504) return 504;
  return 502;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function integerValue(value: unknown): number | undefined {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/.test(value)
        ? Number(value)
        : undefined;
  return parsed !== undefined && Number.isSafeInteger(parsed) && parsed >= 0
    ? parsed
    : undefined;
}

function resolveStopPrice(fields: StopLossPriceFields): string | undefined {
  if (fields.stop_price !== undefined && fields.stop_limit_price !== undefined) {
    return undefined;
  }
  return fields.stop_price ?? fields.stop_limit_price;
}

function bufferedStopLimitPrice(
  stopPrice: string,
  orderSide: "buy" | "sell",
): string | undefined {
  const [wholePart, fractionalPart = ""] = stopPrice.split(".");
  const scale = 10n ** BigInt(fractionalPart.length);
  const price = BigInt(wholePart) * scale + BigInt(fractionalPart || "0");
  const buffer = STOP_LOSS_BUFFER_POINTS * scale;
  const bufferedPrice = orderSide === "sell" ? price - buffer : price + buffer;
  if (bufferedPrice <= 0n) return undefined;

  const whole = bufferedPrice / scale;
  const fraction = (bufferedPrice % scale)
    .toString()
    .padStart(fractionalPart.length, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}
