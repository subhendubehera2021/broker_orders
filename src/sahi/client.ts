export interface SahiConfig {
  keyId: string;
  secret: string;
  requestTimeoutMs: number;
}

export interface SahiAccessToken {
  accessToken: string;
  expiresAt?: string;
}

export interface SahiLoginInput {
  totp?: string;
}

export interface SahiOrderInput {
  exchange_segment: "NSE" | "NFO" | "BSE" | "BFO";
  symbol: string;
  txn_type: "B" | "S";
  qty: number;
  order_type: "LMT" | "MKT" | "SL-LMT" | "SL-MKT";
  product: "C" | "I" | "M" | "F";
  validity: "DAY" | "IOC";
  price: number;
  trigger_price?: number;
  disclosed_qty?: number;
  market_protection?: number;
  variant?: "REGULAR" | "AMO";
}

export type SahiModifyOrderInput = Partial<
  Pick<
    SahiOrderInput,
    | "qty"
    | "order_type"
    | "validity"
    | "price"
    | "trigger_price"
    | "disclosed_qty"
    | "market_protection"
  >
>;

export class SahiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly upstreamCode?: string,
  ) {
    super(message);
    this.name = "SahiError";
  }
}

const AUTH_BASE_URL = "https://apis.sahi.com/";
const API_BASE_URL = "https://direct.sahi.com/";

export class SahiClient {
  constructor(
    private readonly config: SahiConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async login(input: SahiLoginInput = {}): Promise<SahiAccessToken> {
    if (input.totp !== undefined && !/^\d{6}$/.test(input.totp)) {
      throw new SahiError("Sahi TOTP must be a six-digit code", 400);
    }

    const response = await this.requestJson(
      new URL("api/v1/apikeys/token", AUTH_BASE_URL),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key_id: this.config.keyId,
          secret: this.config.secret,
          ...(input.totp ? { totp: input.totp } : {}),
        }),
      },
    );
    if (!isRecord(response) || typeof response.access_token !== "string") {
      throw new SahiError("Sahi returned an incomplete access-token response", 502);
    }
    return {
      accessToken: response.access_token,
      ...(typeof response.expires_at === "string" ? { expiresAt: response.expires_at } : {}),
    };
  }

  getProfile(token: string): Promise<unknown> {
    return this.apiRequest(token, "v1/profile");
  }

  getFunds(token: string): Promise<unknown> {
    return this.apiRequest(token, "v1/funds");
  }

  getPositions(token: string): Promise<unknown> {
    return this.apiRequest(token, "v1/positions");
  }

  getOrderBook(token: string): Promise<unknown> {
    return this.apiRequest(token, "v1/orders");
  }

  getLtp(token: string, instrumentIds: string): Promise<unknown> {
    const url = new URL("v1/marketdata/ltp", API_BASE_URL);
    url.searchParams.set("i", instrumentIds);
    return this.apiRequest(token, url);
  }

  getQuotes(token: string, instrumentIds: string): Promise<unknown> {
    const url = new URL("v1/marketdata/quotes", API_BASE_URL);
    url.searchParams.set("i", instrumentIds);
    return this.apiRequest(token, url);
  }

  placeOrder(token: string, order: SahiOrderInput): Promise<unknown> {
    return this.apiRequest(token, "v1/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(order),
    });
  }

  modifyOrder(token: string, orderId: string, update: SahiModifyOrderInput): Promise<unknown> {
    return this.apiRequest(token, `v1/orders/${encodeURIComponent(orderId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(update),
    });
  }

  cancelOrder(token: string, orderId: string): Promise<unknown> {
    return this.apiRequest(token, `v1/orders/${encodeURIComponent(orderId)}`, {
      method: "DELETE",
    });
  }

  private apiRequest(
    token: string,
    path: string | URL,
    init: RequestInit = {},
  ): Promise<unknown> {
    if (!token.trim()) {
      throw new SahiError("Sahi access token is missing", 401);
    }
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    headers.set("Accept", "application/json");
    return this.requestJson(
      path instanceof URL ? path : new URL(path, API_BASE_URL),
      { ...init, headers },
    );
  }

  private async requestJson(url: URL, init: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(this.config.requestTimeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new SahiError("Sahi request timed out", 504);
      }
      throw new SahiError("Unable to reach Sahi", 503);
    }

    if (!response.ok) {
      const { code } = await readError(response);
      throw new SahiError(
        `Sahi rejected the API request (HTTP ${response.status})`,
        response.status,
        code,
      );
    }
    if (response.status === 204) return undefined;
    try {
      return await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new SahiError("Sahi returned an invalid JSON response", 502);
      }
      throw error;
    }
  }
}

async function readError(response: Response): Promise<{ code?: string }> {
  try {
    const body: unknown = await response.json();
    if (!isRecord(body)) return {};
    const code = body.code;
    return typeof code === "string" || typeof code === "number" ? { code: String(code) } : {};
  } catch {
    return {};
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
