import { createHmac } from "node:crypto";

const API_BASE_URL = "https://cdn-ind.testnet.deltaex.org";
const ORDERS_PATH = "/v2/orders";
const BRACKET_ORDERS_PATH = "/v2/orders/bracket";

type DeltaDemoMmp = "disabled" | "mmp1" | "mmp2" | "mmp3" | "mmp4" | "mmp5";
type DeltaDemoTriggerMethod = "mark_price" | "last_traded_price" | "spot_price";

export interface DeltaDemoBracketEntryOrderInput extends DeltaDemoCreateOrderInput {
  order_type: "limit_order";
  stop_order_type: "stop_loss_order";
  stop_price: string;
  limit_price: string;
  bracket_stop_loss_limit_price: string;
  bracket_stop_loss_price: string;
  bracket_take_profit_limit_price: string;
  bracket_take_profit_price: string;
}

export interface DeltaDemoBracketLegInput {
  order_type: "limit_order";
  stop_price: string;
  limit_price: string;
  trail_amount?: string;
}

export interface DeltaDemoCreatePositionBracketInput {
  product_id: number;
  product_symbol?: string;
  stop_loss_order: DeltaDemoBracketLegInput;
  take_profit_order: DeltaDemoBracketLegInput;
  bracket_stop_trigger_method?: DeltaDemoTriggerMethod;
}

export interface DeltaDemoModifyBracketOrderInput {
  id: number;
  product_id: number;
  product_symbol?: string;
  bracket_stop_loss_limit_price?: string;
  bracket_stop_loss_price?: string;
  bracket_take_profit_limit_price?: string;
  bracket_take_profit_price?: string;
  bracket_trail_amount?: string;
  bracket_stop_trigger_method?: DeltaDemoTriggerMethod;
}

export interface DeltaDemoModifyOrderInput {
  id: number;
  product_id: number;
  product_symbol?: string;
  limit_price?: string;
  size?: number;
  mmp?: DeltaDemoMmp;
  post_only?: boolean;
  stop_price?: string;
  trail_amount?: string;
}

export interface DeltaDemoCancelOrderInput {
  product_id: number;
  id?: number;
  client_order_id?: string;
}

export interface DeltaDemoCreateOrderInput {
  product_id: number;
  size: number;
  side: "buy" | "sell";
  order_type: "limit_order" | "market_order";
  product_symbol?: string;
  limit_price?: string;
  stop_order_type?: "stop_loss_order" | "take_profit_order";
  stop_price?: string;
  trail_amount?: string;
  stop_trigger_method?: DeltaDemoTriggerMethod;
  bracket_stop_trigger_method?: DeltaDemoTriggerMethod;
  bracket_stop_loss_limit_price?: string;
  bracket_stop_loss_price?: string;
  bracket_trail_amount?: string;
  bracket_take_profit_limit_price?: string;
  bracket_take_profit_price?: string;
  time_in_force?: "gtc" | "ioc";
  mmp?: DeltaDemoMmp;
  post_only?: boolean;
  reduce_only?: boolean;
  client_order_id?: string;
  cancel_orders_accepted?: boolean;
}

export class DeltaExchangeDemoError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly upstreamCode?: string,
  ) {
    super(message);
    this.name = "DeltaExchangeDemoError";
  }
}

export class DeltaExchangeDemoClient {
  constructor(
    private readonly options: {
      apiKey: string;
      apiSecret: string;
      requestTimeoutMs: number;
    },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!options.apiKey.trim() || !options.apiSecret.trim()) {
      throw new Error("Delta Demo API key and secret must be configured");
    }
    if (!Number.isSafeInteger(options.requestTimeoutMs) || options.requestTimeoutMs < 1) {
      throw new Error("Delta Demo requestTimeoutMs must be a positive integer");
    }
  }

  async placeOrder(order: DeltaDemoCreateOrderInput): Promise<Record<string, unknown>> {
    return this.submitOrderRequest("POST", order, "placement");
  }

  async getOrder(orderId: number): Promise<Record<string, unknown>> {
    if (!Number.isSafeInteger(orderId) || orderId < 1) {
      throw new Error("Delta Demo order ID must be a positive safe integer");
    }
    return this.submitOrderRequest(
      "GET",
      undefined,
      "lookup",
      `${ORDERS_PATH}/${orderId}`,
    );
  }

  async modifyOrder(order: DeltaDemoModifyOrderInput): Promise<Record<string, unknown>> {
    return this.submitOrderRequest("PUT", order, "modification");
  }

  async modifyBracketOrder(
    order: DeltaDemoModifyBracketOrderInput,
  ): Promise<Record<string, unknown>> {
    return this.submitOrderRequest("PUT", order, "bracket modification", BRACKET_ORDERS_PATH);
  }

  async createPositionBracket(
    order: DeltaDemoCreatePositionBracketInput,
  ): Promise<Record<string, unknown>> {
    return this.submitOrderRequest("POST", order, "bracket placement", BRACKET_ORDERS_PATH);
  }

  async cancelOrder(order: DeltaDemoCancelOrderInput): Promise<Record<string, unknown>> {
    return this.submitOrderRequest("DELETE", order, "cancellation");
  }

  private async submitOrderRequest(
    method: "GET" | "POST" | "PUT" | "DELETE",
    order: object | undefined,
    operation: string,
    path = ORDERS_PATH,
  ): Promise<Record<string, unknown>> {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const payload = order ? JSON.stringify(order) : "";
    const signature = createHmac("sha256", this.options.apiSecret)
      .update(`${method}${timestamp}${path}${payload}`)
      .digest("hex");

    let response: Response;
    try {
      response = await this.fetchImpl(`${API_BASE_URL}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "broker-orders-api",
          "api-key": this.options.apiKey,
          timestamp,
          signature,
        },
        ...(order ? { body: payload } : {}),
        signal: AbortSignal.timeout(this.options.requestTimeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new DeltaExchangeDemoError("Delta Exchange Demo request timed out", 504);
      }
      throw new DeltaExchangeDemoError("Unable to reach Delta Exchange Demo", 503);
    }

    let responseBody: unknown;
    try {
      responseBody = await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new DeltaExchangeDemoError("Delta Exchange Demo returned an invalid response", 502);
      }
      throw error;
    }

    if (!isRecord(responseBody)) {
      throw new DeltaExchangeDemoError("Delta Exchange Demo returned an invalid response", 502);
    }

    if (!response.ok || responseBody.success === false) {
      const error = isRecord(responseBody.error) ? responseBody.error : undefined;
      const codeValue = error?.code;
      const code =
        typeof codeValue === "string" || typeof codeValue === "number"
          ? String(codeValue)
          : undefined;
      const message =
        typeof error?.message === "string"
          ? sanitizeMessage(error.message)
          : undefined;
      const statusCode = response.ok ? 400 : response.status;
      throw new DeltaExchangeDemoError(
        `Delta Exchange Demo rejected order ${operation}${code ? ` (${code})` : ""}${message ? `: ${message}` : ""}`,
        statusCode,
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
