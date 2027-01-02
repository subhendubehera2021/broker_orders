import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { errorResponseSchema, validateApiKey } from "../http-utils.js";
import { FyersClient, FyersError, type FyersClientOptions } from "./client.js";

const CALLBACK_PATH = "/api/fyers/auth/callback";
const STATE_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

interface FyersLoginBody {
  appId: string;
  secretKey: string;
  redirectUri: string;
  tokenRequestField: "appId" | "appIdHash";
}

interface FyersCallbackQuery {
  auth_code?: string;
  state?: string;
}

export interface FyersRouteClient {
  createLoginUrl(state: string): URL;
  generateAccessToken(authCode: string): Promise<string>;
}

export interface FyersRoutesOptions {
  apiKey: string;
  clientFactory?: (options: FyersClientOptions) => FyersRouteClient;
}

export function registerFyersRoutes(
  api: FastifyInstance,
  { apiKey, clientFactory = (options) => new FyersClient(options) }: FyersRoutesOptions,
): void {
  const loginStates = new Map<
    string,
    { client: FyersRouteClient; appId: string; expiresAt: number }
  >();
  const sessions = new Map<string, { accessToken: string; expiresAt: number }>();

  api.post<{ Body: FyersLoginBody }>(
    "/api/fyers/auth/login",
    {
      schema: {
        tags: ["Fyers"],
        summary: "Start Fyers login for any configured app",
        description:
          "Creates an authorization URL for the supplied Fyers app. Requires this app's x-api-key. The secret is accepted only in the HTTPS request body and is never returned or logged.",
        headers: {
          type: "object",
          properties: { "x-api-key": { type: "string" } },
        },
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["appId", "secretKey", "redirectUri", "tokenRequestField"],
          additionalProperties: false,
          properties: {
            appId: { type: "string", minLength: 1, maxLength: 256 },
            secretKey: { type: "string", minLength: 1, maxLength: 512 },
            redirectUri: {
              type: "string",
              format: "uri",
              maxLength: 2048,
              description: `Must be HTTPS and use the shared callback path ${CALLBACK_PATH}.`,
            },
            tokenRequestField: {
              type: "string",
              enum: ["appIdHash", "appId"],
              description:
                "Use appIdHash for standard Fyers apps and appId for PFyers.",
            },
          },
        },
        response: {
          200: {
            type: "object",
            required: ["loginUrl", "state", "appId"],
            properties: {
              loginUrl: { type: "string", format: "uri" },
              state: { type: "string" },
              appId: { type: "string" },
            },
          },
          400: errorResponseSchema,
          401: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
      if (!hasValidApiKey(request.headers["x-api-key"], apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }

      const appId = request.body.appId.trim();
      const secretKey = request.body.secretKey.trim();
      const redirectUri = request.body.redirectUri.trim();
      if (!appId || !secretKey || !isValidCallbackUri(redirectUri)) {
        return reply.code(400).send({
          error: `appId and secretKey are required, and redirectUri must be an HTTPS URL ending in ${CALLBACK_PATH}`,
        });
      }

      const now = Date.now();
      for (const [state, context] of loginStates) {
        if (context.expiresAt <= now) loginStates.delete(state);
      }

      const client = clientFactory({
        appId,
        secretKey,
        redirectUri,
        tokenRequestField: request.body.tokenRequestField,
      });
      const state = randomUUID();
      loginStates.set(state, { client, appId, expiresAt: now + STATE_TTL_MS });
      return {
        loginUrl: client.createLoginUrl(state).toString(),
        state,
        appId,
      };
    },
  );

  api.get<{ Querystring: FyersCallbackQuery }>(
    "/api/fyers/auth/callback",
    {
      schema: {
        tags: ["Fyers"],
        summary: "Complete a Fyers login",
        description:
          "Shared OAuth callback for all Fyers apps. The state maps the callback to the app credentials supplied to the login endpoint.",
        querystring: {
          type: "object",
          properties: {
            auth_code: { type: "string", maxLength: 4096 },
            state: { type: "string", maxLength: 128 },
          },
          additionalProperties: true,
        },
        response: {
          200: {
            type: "object",
            required: ["authenticated", "appId"],
            properties: {
              authenticated: { type: "boolean", const: true },
              appId: { type: "string" },
            },
          },
          400: errorResponseSchema,
          401: errorResponseSchema,
          502: errorResponseSchema,
          504: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
      const { state, auth_code: authCode } = request.query;
      if (!state) {
        return reply.code(400).send({ error: "Fyers login state is missing, expired, or invalid" });
      }
      const context = loginStates.get(state);
      if (!context || context.expiresAt <= Date.now()) {
        loginStates.delete(state);
        return reply.code(400).send({ error: "Fyers login state is missing, expired, or invalid" });
      }
      loginStates.delete(state);
      if (!authCode?.trim()) {
        return reply.code(400).send({ error: "Fyers authorization code is missing" });
      }

      try {
        const accessToken = await context.client.generateAccessToken(authCode);
        sessions.set(context.appId, {
          accessToken,
          expiresAt: Date.now() + SESSION_TTL_MS,
        });
        return { authenticated: true, appId: context.appId };
      } catch (error) {
        const statusCode = error instanceof FyersError ? error.statusCode : 502;
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Fyers authentication failed",
        );
        return reply.code(statusCode).send({
          error: error instanceof FyersError ? error.message : "Fyers authentication failed",
        });
      }
    },
  );

  api.get<{ Querystring: { appId: string } }>(
    "/api/fyers/auth/session-details",
    {
      schema: {
        tags: ["Fyers"],
        summary: "Get the active session for a Fyers app",
        description:
          "Returns the app ID and active access token for any browser. Requires this app's x-api-key; treat the response as highly sensitive.",
        headers: {
          type: "object",
          properties: { "x-api-key": { type: "string" } },
        },
        security: [{ AppApiKey: [] }],
        querystring: {
          type: "object",
          required: ["appId"],
          properties: { appId: { type: "string", minLength: 1, maxLength: 256 } },
        },
        response: {
          200: {
            type: "object",
            required: ["authenticated", "appId", "accessToken", "expiresAt"],
            properties: {
              authenticated: { type: "boolean", const: true },
              appId: { type: "string" },
              accessToken: { type: "string" },
              expiresAt: { type: "string", format: "date-time" },
            },
          },
          401: errorResponseSchema,
          400: errorResponseSchema,
          404: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
      if (!hasValidApiKey(request.headers["x-api-key"], apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      const appId = request.query.appId.trim();
      if (!appId) {
        return reply.code(400).send({ error: "appId is required" });
      }
      const session = sessions.get(appId);
      if (!session || session.expiresAt <= Date.now()) {
        if (session) sessions.delete(appId);
        return reply.code(404).send({ error: "No active Fyers session found for this appId" });
      }
      return {
        authenticated: true,
        appId,
        accessToken: session.accessToken,
        expiresAt: new Date(session.expiresAt).toISOString(),
      };
    },
  );

  api.post<{ Body: { appId: string } }>(
    "/api/fyers/auth/logout",
    {
      schema: {
        tags: ["Fyers"],
        summary: "Clear the active session for a Fyers app",
        headers: {
          type: "object",
          properties: { "x-api-key": { type: "string" } },
        },
        security: [{ AppApiKey: [] }],
        body: {
          type: "object",
          required: ["appId"],
          additionalProperties: false,
          properties: { appId: { type: "string", minLength: 1, maxLength: 256 } },
        },
        response: {
          200: {
            type: "object",
            required: ["authenticated", "appId"],
            properties: {
              authenticated: { type: "boolean", const: false },
              appId: { type: "string" },
            },
          },
          401: errorResponseSchema,
          400: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!hasValidApiKey(request.headers["x-api-key"], apiKey)) {
        return reply.code(401).send({ error: "Invalid or missing x-api-key header" });
      }
      const appId = request.body.appId.trim();
      if (!appId) {
        return reply.code(400).send({ error: "appId is required" });
      }
      sessions.delete(appId);
      return { authenticated: false, appId };
    },
  );
}

function hasValidApiKey(header: string | string[] | undefined, apiKey: string): boolean {
  const providedKey = typeof header === "string" ? header.trim() : undefined;
  return validateApiKey(providedKey, apiKey);
}

function isValidCallbackUri(value: string): boolean {
  try {
    const uri = new URL(value);
    return (
      uri.protocol === "https:" &&
      !uri.username &&
      !uri.password &&
      !uri.search &&
      !uri.hash &&
      uri.pathname === CALLBACK_PATH
    );
  } catch {
    return false;
  }
}
