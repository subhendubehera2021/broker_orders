import { createHmac } from "node:crypto";

const API_BASE_URL = "https://api.india.delta.exchange";
const ORDERS_PATH = "/v2/orders";

export type DeltaProdTriggerMethod = "mark_price" | "last_traded_price" | "spot_price";

export interface DeltaProdCreateOrderInput {
  product_id?: number;
  product_symbol?: string;
  size: number;
  side: "buy" | "sell";
  order_type: "limit_order" | "market_order";
  limit_price?: string;
  stop_order_type?: "stop_loss_order" | "take_profit_order";
  stop_price?: string;
  trail_amount?: string;
  stop_trigger_method?: DeltaProdTriggerMethod;
  bracket_stop_trigger_method?: DeltaProdTriggerMethod;
  bracket_stop_loss_limit_price?: string;
  bracket_stop_loss_price?: string;
  bracket_trail_amount?: string;
  bracket_take_profit_limit_price?: string;
  bracket_take_profit_price?: string;
  time_in_force?: "gtc" | "ioc";
  mmp?: "disabled" | "mmp1" | "mmp2" | "mmp3" | "mmp4" | "mmp5";
  post_only?: boolean;
  reduce_only?: boolean;
  client_order_id?: string;
  cancel_orders_accepted?: boolean;
}

export interface DeltaProdModifyOrderInput {
  id: number;
  product_id: number;
  product_symbol?: string;
  limit_price?: string;
  size?: number;
  mmp?: "disabled" | "mmp1" | "mmp2" | "mmp3" | "mmp4" | "mmp5";
  post_only?: boolean;
  stop_price?: string;
  trail_amount?: string;
}

export interface DeltaProdCancelOrderInput {
  product_id: number;
  id?: number;
  client_order_id?: string;
}

export class DeltaExchangeProdError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly upstreamCode?: string,
  ) {
    super(message);
    this.name = "DeltaExchangeProdError";
  }
}

export class DeltaExchangeProdClient {
  constructor(
    private readonly options: {
      apiKey: string;
      apiSecret: string;
      requestTimeoutMs: number;
    },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!options.apiKey.trim() || !options.apiSecret.trim()) {
      throw new Error("Delta production API key and secret must be configured");
    }
    if (!Number.isSafeInteger(options.requestTimeoutMs) || options.requestTimeoutMs < 1) {
      throw new Error("Delta production requestTimeoutMs must be a positive integer");
    }
  }

  async placeOrder(order: DeltaProdCreateOrderInput): Promise<Record<string, unknown>> {
    return this.submitOrderRequest("POST", order, "placement");
  }

  async modifyOrder(order: DeltaProdModifyOrderInput): Promise<Record<string, unknown>> {
    return this.submitOrderRequest("PUT", order, "modification");
  }

  async cancelOrder(order: DeltaProdCancelOrderInput): Promise<Record<string, unknown>> {
    return this.submitOrderRequest("DELETE", order, "cancellation");
  }

  private async submitOrderRequest(
    method: "POST" | "PUT" | "DELETE",
    order: object,
    operation: string,
  ): Promise<Record<string, unknown>> {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const payload = JSON.stringify(order);
    const signature = createHmac("sha256", this.options.apiSecret)
      .update(`${method}${timestamp}${ORDERS_PATH}${payload}`)
      .digest("hex");

    let response: Response;
    try {
      response = await this.fetchImpl(`${API_BASE_URL}${ORDERS_PATH}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "broker-orders-api",
          "api-key": this.options.apiKey,
          timestamp,
          signature,
        },
        body: payload,
        signal: AbortSignal.timeout(this.options.requestTimeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new DeltaExchangeProdError("Delta Exchange production request timed out", 504);
      }
      throw new DeltaExchangeProdError("Unable to reach Delta Exchange production", 503);
    }

    let responseBody: unknown;
    try {
      responseBody = await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new DeltaExchangeProdError(
          "Delta Exchange production returned an invalid response",
          502,
        );
      }
      throw error;
    }

    if (!isRecord(responseBody)) {
      throw new DeltaExchangeProdError(
        "Delta Exchange production returned an invalid response",
        502,
      );
    }

    if (!response.ok || responseBody.success === false) {
      const error = isRecord(responseBody.error) ? responseBody.error : undefined;
      const codeValue = error?.code;
      const code =
        typeof codeValue === "string" || typeof codeValue === "number"
          ? String(codeValue)
          : undefined;
      const upstreamMessage =
        typeof error?.message === "string" ? sanitizeMessage(error.message) : undefined;
      throw new DeltaExchangeProdError(
        `Delta Exchange production rejected order ${operation}${code ? ` (${code})` : ""}${upstreamMessage ? `: ${upstreamMessage}` : ""}`,
        response.ok ? 400 : response.status,
        code,
      );
    }

    return responseBody;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeMessage(value: string): string | undefined {
  const message = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return message ? message.slice(0, 300) : undefined;
}
