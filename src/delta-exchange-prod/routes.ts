import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config.js";
import { errorResponseSchema, validateApiKey } from "../http-utils.js";
import {
  DeltaExchangeProdError,
  type DeltaProdCancelOrderInput,
  type DeltaProdCreateOrderInput,
  type DeltaProdModifyOrderInput,
} from "./client.js";

const decimalString = {
  type: "string",
  pattern: "^[0-9]+(?:\\.[0-9]+)?$",
  minLength: 1,
  maxLength: 32,
};

const triggerMethod = {
  type: "string",
  enum: ["mark_price", "last_traded_price", "spot_price"],
};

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
  stop_trigger_method: triggerMethod,
  bracket_stop_trigger_method: triggerMethod,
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

export interface DeltaExchangeProdRouteClient {
  placeOrder(order: DeltaProdCreateOrderInput): Promise<Record<string, unknown>>;
  modifyOrder(order: DeltaProdModifyOrderInput): Promise<Record<string, unknown>>;
  cancelOrder(order: DeltaProdCancelOrderInput): Promise<Record<string, unknown>>;
}

export function registerDeltaExchangeProdRoutes(
  api: FastifyInstance,
  options: { config: AppConfig; client?: DeltaExchangeProdRouteClient },
): void {
  api.post<{ Body: DeltaProdCreateOrderInput }>(
    "/api/delta-prod/orders",
    {
      schema: {
        tags: ["Delta Exchange Production Orders"],
        summary: "Place a live Delta Exchange order",
        description:
          "Places a live order through Delta Exchange India's production API. Use with care: this can create real positions and financial exposure.",
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["size", "side", "order_type"],
          additionalProperties: false,
          properties: orderProperties,
          anyOf: [{ required: ["product_id"] }, { required: ["product_symbol"] }],
          not: { required: ["product_id", "product_symbol"] },
          allOf: [
            {
              if: {
                properties: { order_type: { const: "limit_order" } },
                required: ["order_type"],
              },
              then: { required: ["limit_price"] },
            },
            {
              if: { required: ["stop_order_type"] },
              then: { required: ["stop_price"] },
            },
          ],
        },
        response: {
          201: { type: "object", additionalProperties: true },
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
        return reply.code(503).send({
          error: "Delta Exchange production API credentials are not configured",
        });
      }

      try {
        const result = await options.client.placeOrder(request.body);
        return reply.code(201).send(result);
      } catch (error) {
        const statusCode = deltaProdRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Delta Exchange production order request failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeProdError
              ? error.message
              : "Delta Exchange production order could not be submitted",
        });
      }
    },
  );

  api.put<{ Body: DeltaProdModifyOrderInput }>(
    "/api/delta-prod/orders",
    {
      schema: {
        tags: ["Delta Exchange Production Orders"],
        summary: "Modify a live Delta Exchange order",
        description:
          "Modifies a live production order by Delta order ID and product ID. Use with care.",
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["id", "product_id"],
          additionalProperties: false,
          properties: {
            id: { type: "integer", minimum: 1 },
            product_id: { type: "integer", minimum: 1 },
            product_symbol: orderProperties.product_symbol,
            limit_price: orderProperties.limit_price,
            size: orderProperties.size,
            mmp: orderProperties.mmp,
            post_only: orderProperties.post_only,
            stop_price: orderProperties.stop_price,
            trail_amount: orderProperties.trail_amount,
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!options.client) {
        return reply.code(503).send({
          error: "Delta Exchange production API credentials are not configured",
        });
      }

      try {
        return await options.client.modifyOrder(request.body);
      } catch (error) {
        const statusCode = deltaProdRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Delta Exchange production order modification failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeProdError
              ? error.message
              : "Delta Exchange production order could not be modified",
        });
      }
    },
  );

  api.delete<{ Body: DeltaProdCancelOrderInput }>(
    "/api/delta-prod/orders",
    {
      schema: {
        tags: ["Delta Exchange Production Orders"],
        summary: "Cancel a live Delta Exchange order",
        description:
          "Cancels a live production order by Delta order ID or client order ID, together with the product ID. Use with care.",
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["product_id"],
          additionalProperties: false,
          properties: {
            id: { type: "integer", minimum: 1 },
            client_order_id: orderProperties.client_order_id,
            product_id: { type: "integer", minimum: 1 },
          },
          anyOf: [{ required: ["id"] }, { required: ["client_order_id"] }],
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
      if (!providedKey || !validateApiKey(providedKey, options.config.apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      if (!options.client) {
        return reply.code(503).send({
          error: "Delta Exchange production API credentials are not configured",
        });
      }

      try {
        return await options.client.cancelOrder(request.body);
      } catch (error) {
        const statusCode = deltaProdRequestStatus(error);
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Delta Exchange production order cancellation failed",
        );
        return reply.code(statusCode).send({
          error:
            error instanceof DeltaExchangeProdError
              ? error.message
              : "Delta Exchange production order could not be cancelled",
        });
      }
    },
  );
}

function deltaProdRequestStatus(error: unknown): 400 | 429 | 502 | 503 | 504 {
  if (!(error instanceof DeltaExchangeProdError)) return 502;
  if (error.statusCode === 400) return 400;
  if (error.statusCode === 429) return 429;
  if (error.statusCode === 503) return 503;
  if (error.statusCode === 504) return 504;
  return 502;
}
