import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { errorResponseSchema } from "../http-utils.js";
import { FyersError } from "./client.js";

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
  routeBase?: string;
  pagePath?: string;
  cookiePrefix?: string;
  swaggerTag?: string;
  includeAppIdInSession?: boolean;
}

export function registerFyersRoutes(
  api: FastifyInstance,
  {
    config,
    client,
    routeBase = "/api/fyers/auth",
    pagePath = "/fyers",
    cookiePrefix = "fyers",
    swaggerTag = "Fyers",
    includeAppIdInSession = false,
  }: FyersRoutesOptions,
): void {
  const loginStates = new Map<string, number>();
  const sessions = new Map<string, { accessToken: string; expiresAt: number }>();
  const stateCookie = `${cookiePrefix}_oauth_state`;
  const sessionCookie = `${cookiePrefix}_ui_session`;
  const cookiePath = `${routeBase.replace(/\/auth$/, "")}/`;

  api.get(
    `${routeBase}/login`,
    {
      schema: {
        tags: [swaggerTag],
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
      reply.header("Set-Cookie", cookieHeader(stateCookie, state, STATE_TTL_MS, cookiePath));
      return { loginUrl: client.createLoginUrl(state).toString() };
    },
  );

  api.get<{ Querystring: FyersCallbackQuery }>(
    `${routeBase}/callback`,
    {
      schema: {
        tags: [swaggerTag],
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
      const requestStateCookie = getCookie(request, stateCookie);
      if (
        !client ||
        !config ||
        !state ||
        !request.query.auth_code ||
        requestStateCookie !== state ||
        !stateExpiry ||
        stateExpiry <= Date.now()
      ) {
        if (state) loginStates.delete(state);
        clearCookie(reply, stateCookie, cookiePath);
        return reply.redirect(`${pagePath}?login=failed`);
      }

      loginStates.delete(state);
      clearCookie(reply, stateCookie, cookiePath);
      try {
        const accessToken = await client.generateAccessToken(request.query.auth_code);
        const sessionId = randomUUID();
        sessions.set(sessionId, { accessToken, expiresAt: Date.now() + SESSION_TTL_MS });
        reply.header(
          "Set-Cookie",
          [
            expiredCookie(stateCookie, cookiePath),
            cookieHeader(sessionCookie, sessionId, SESSION_TTL_MS, cookiePath),
          ],
        );
        return reply.redirect(`${pagePath}?login=success`);
      } catch (error) {
        const statusCode = error instanceof FyersError ? error.statusCode : 502;
        request.log.error(
          { statusCode, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Fyers authentication failed",
        );
        return reply.redirect(`${pagePath}?login=failed`);
      }
    },
  );

  api.get(
    `${routeBase}/session`,
    {
      schema: {
        tags: [swaggerTag],
        summary: "Get the current browser's Fyers access token",
        response: {
          200: {
            type: "object",
            required: ["authenticated"],
            properties: {
              authenticated: { type: "boolean" },
              accessToken: { type: "string" },
              ...(includeAppIdInSession ? { appId: { type: "string" } } : {}),
            },
          },
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
      const sessionId = getCookie(request, sessionCookie);
      const session = sessionId ? sessions.get(sessionId) : undefined;
      if (!session || session.expiresAt <= Date.now()) {
        if (sessionId) sessions.delete(sessionId);
        clearCookie(reply, sessionCookie, cookiePath);
        return {
          authenticated: false,
          ...(includeAppIdInSession && config ? { appId: config.appId } : {}),
        };
      }
      return {
        authenticated: true,
        accessToken: session.accessToken,
        ...(includeAppIdInSession && config ? { appId: config.appId } : {}),
      };
    },
  );

  api.post(
    `${routeBase}/logout`,
    {
      schema: {
        tags: [swaggerTag],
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
      const sessionId = getCookie(request, sessionCookie);
      if (sessionId) sessions.delete(sessionId);
      clearCookie(reply, sessionCookie, cookiePath);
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
  path: string,
): string {
  return `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=${path}; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
}

function expiredCookie(name: string, path: string): string {
  return `${name}=; HttpOnly; Secure; SameSite=Lax; Path=${path}; Max-Age=0`;
}

function clearCookie(
  reply: { header(name: string, value: string | string[]): unknown },
  name: string,
  path: string,
): void {
  reply.header("Set-Cookie", expiredCookie(name, path));
}
