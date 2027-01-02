import { createHash } from "node:crypto";

const AUTHORIZATION_URL = "https://api-t1.fyers.in/api/v3/generate-authcode";
const TOKEN_URL = "https://api-t1.fyers.in/api/v3/validate-authcode";
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

export interface FyersClientOptions {
  appId: string;
  secretKey: string;
  redirectUri: string;
  requestTimeoutMs?: number;
  tokenRequestField?: "APP_ID" | "appIdHash";
}

export class FyersError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "FyersError";
  }
}

export class FyersClient {
  private readonly requestTimeoutMs: number;

  constructor(
    private readonly options: FyersClientOptions,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!options.appId.trim() || !options.secretKey.trim() || !options.redirectUri.trim()) {
      throw new Error("Fyers appId, secretKey, and redirectUri must be configured");
    }

    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    if (!Number.isSafeInteger(this.requestTimeoutMs) || this.requestTimeoutMs < 1) {
      throw new Error("Fyers requestTimeoutMs must be a positive integer");
    }
  }

  createLoginUrl(state: string): URL {
    if (!state.trim()) {
      throw new FyersError("Fyers login state must not be empty", 400);
    }

    const url = new URL(AUTHORIZATION_URL);
    url.searchParams.set("client_id", this.options.appId);
    url.searchParams.set("redirect_uri", this.options.redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    return url;
  }

  async generateAccessToken(authCode: string): Promise<string> {
    if (!authCode.trim()) {
      throw new FyersError("Fyers authorization code must not be empty", 400);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grant_type: "authorization_code",
          ...(this.options.tokenRequestField === "APP_ID"
            ? { APP_ID: this.options.appId }
            : {
                appIdHash: createHash("sha256")
                  .update(`${this.options.appId}:${this.options.secretKey}`)
                  .digest("hex"),
              }),
          code: authCode,
        }),
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new FyersError("Fyers token request timed out", 504);
      }
      throw new FyersError("Fyers token request failed", 502);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new FyersError("Fyers returned an invalid token response", 502);
    }
    if (!response.ok) {
      throw new FyersError("Fyers rejected the token request", response.status >= 500 ? 502 : 401);
    }
    if (
      typeof payload !== "object" ||
      payload === null ||
      !("access_token" in payload) ||
      typeof payload.access_token !== "string" ||
      !payload.access_token.trim()
    ) {
      throw new FyersError("Fyers returned an invalid token response", 502);
    }

    return payload.access_token;
  }
}
