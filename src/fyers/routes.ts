import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { errorResponseSchema } from "../http-utils.js";
import { FyersError } from "./client.js";

const STATE_COOKIE = "fyers_oauth_state";
const SESSION_COOKIE = "fyers_ui_session";
const STATE_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

interface FyersCallbackQuery {
  auth_code?: string;
  state?: string;
}

export interface FyersRouteClient {
  createLoginUrl(state: string): URL;
  generateAccessToken(authCode: string): Promise<string>;
}

interface FyersRouteConfig {
  appId: string;
  secretKey: string;
  redirectUri: string;
}

export interface FyersRoutesOptions {
  config?: FyersRouteConfig;
  client?: FyersRouteClient;
}

export function registerFyersRoutes(
  api: FastifyInstance,
  { config, client }: FyersRoutesOptions,
): void {
  const loginStates = new Map<string, number>();
  const sessions = new Map<string, { accessToken: string; expiresAt: number }>();

  api.get(
    "/api/fyers/auth/login",
    {
      schema: {
        tags: ["Fyers"],
        summary: "Start Fyers login",
        response: {
          200: {
            type: "object",
            required: ["loginUrl"],
            properties: { loginUrl: { type: "string", format: "uri" } },
          },
          503: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
      if (!client || !config) {
        return reply.code(503).send({ error: "Fyers API credentials are not configured" });
      }

      const state = randomUUID();
      const now = Date.now();
      for (const [value, expiresAt] of loginStates) {
        if (expiresAt <= now) loginStates.delete(value);
      }
      loginStates.set(state, now + STATE_TTL_MS);
      reply.header("Set-Cookie", cookieHeader(STATE_COOKIE, state, STATE_TTL_MS));
      return { loginUrl: client.createLoginUrl(state).toString() };
    },
  );

  api.get<{ Querystring: FyersCallbackQuery }>(
    "/api/fyers/auth/callback",
    {
      schema: {
        tags: ["Fyers"],
        summary: "Complete Fyers login",
        querystring: {
          type: "object",
          properties: {
            auth_code: { type: "string", maxLength: 4096 },
            state: { type: "string", maxLength: 128 },
          },
          additionalProperties: true,
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
      const state = request.query.state;
      const stateExpiry = state ? loginStates.get(state) : undefined;
      const stateCookie = getCookie(request, STATE_COOKIE);
      if (
        !client ||
        !config ||
        !state ||
        !request.query.auth_code ||
        stateCookie !== state ||
        !stateExpiry ||
        stateExpiry <= Date.now()
      ) {
        if (state) loginStates.delete(state);
        clearCookie(reply, STATE_COOKIE);
        return reply.redirect("/fyers?login=failed");
      }

      loginStates.delete(state);
      clearCookie(reply, STATE_COOKIE);
      try {
        const accessToken = await client.generateAccessToken(request.query.auth_code);
        const sessionId = randomUUID();
        sessions.set(sessionId, { accessToken, expiresAt: Date.now() + SESSION_TTL_MS });
        reply.header(
          "Set-Cookie",
          [
            expiredCookie(STATE_COOKIE),
            cookieHeader(SESSION_COOKIE, sessionId, SESSION_TTL_MS),
          ],
        );
        return reply.redirect("/fyers?login=success");
      } catch (error) {
        const statusCode = error instanceof FyersError ? error.statusCode : 502;
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Fyers authentication failed",
        );
        return reply.redirect("/fyers?login=failed");
      }
    },
  );

  api.get(
    "/api/fyers/auth/session",
    {
      schema: {
        tags: ["Fyers"],
        summary: "Get the current browser's Fyers access token",
        response: {
          200: {
            type: "object",
            required: ["authenticated"],
            properties: {
              authenticated: { type: "boolean" },
              accessToken: { type: "string" },
            },
          },
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
      const sessionId = getCookie(request, SESSION_COOKIE);
      const session = sessionId ? sessions.get(sessionId) : undefined;
      if (!session || session.expiresAt <= Date.now()) {
        if (sessionId) sessions.delete(sessionId);
        clearCookie(reply, SESSION_COOKIE);
        return { authenticated: false };
      }
      return { authenticated: true, accessToken: session.accessToken };
    },
  );

  api.post(
    "/api/fyers/auth/logout",
    {
      schema: {
        tags: ["Fyers"],
        summary: "Clear this browser's Fyers session",
        response: {
          200: {
            type: "object",
            required: ["authenticated"],
            properties: { authenticated: { type: "boolean", const: false } },
          },
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const sessionId = getCookie(request, SESSION_COOKIE);
      if (sessionId) sessions.delete(sessionId);
      clearCookie(reply, SESSION_COOKIE);
      return { authenticated: false };
    },
  );
}

function getCookie(request: FastifyRequest, name: string): string | undefined {
  const cookieHeader = request.headers.cookie;
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [key, ...valueParts] = part.trim().split("=");
    if (key === name) return valueParts.join("=");
  }
  return undefined;
}

function cookieHeader(
  name: string,
  value: string,
  maxAgeMs: number,
): string {
  return `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/api/fyers/; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
}

function expiredCookie(name: string): string {
  return `${name}=; HttpOnly; Secure; SameSite=Lax; Path=/api/fyers/; Max-Age=0`;
}

function clearCookie(
  reply: { header(name: string, value: string | string[]): unknown },
  name: string,
): void {
  reply.header("Set-Cookie", expiredCookie(name));
}
