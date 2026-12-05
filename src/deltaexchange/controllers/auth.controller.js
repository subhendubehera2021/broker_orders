import {
  getDeltaExchangeAuthStatus,
  testDeltaExchangeAuthentication,
} from "../services/deltaexchange-client.js";

export function getAuthStatus(_request, response) {
  response.json(getDeltaExchangeAuthStatus());
}

function getCredentialOverride(body) {
  const isEmptyObject =
    body &&
    typeof body === "object" &&
    !Array.isArray(body) &&
    Object.keys(body).length === 0;
  if (body === undefined || isEmptyObject) {
    return { valid: true, env: process.env };
  }

  const allowedFields = ["DELTA_EXCHANGE_API_KEY", "DELTA_EXCHANGE_API_SECRET"];
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== allowedFields.length ||
    Object.keys(body).some((field) => !allowedFields.includes(field))
  ) {
    return { valid: false };
  }

  const apiKey = body.DELTA_EXCHANGE_API_KEY;
  const apiSecret = body.DELTA_EXCHANGE_API_SECRET;
  if (
    typeof apiKey !== "string" ||
    !apiKey.trim() ||
    typeof apiSecret !== "string" ||
    !apiSecret.trim()
  ) {
    return { valid: false };
  }

  return {
    valid: true,
    env: {
      DELTA_EXCHANGE_API_KEY: apiKey,
      DELTA_EXCHANGE_API_SECRET: apiSecret,
    },
  };
}

export async function testAuth(request, response) {
  const credentialOverride = getCredentialOverride(request.body);
  if (!credentialOverride.valid) {
    response.status(400).json({
      authenticated: false,
      error: "Provide both credentials as non-empty strings, or omit both to use server configuration.",
    });
    return;
  }

  try {
    const result = await testDeltaExchangeAuthentication({
      env: credentialOverride.env,
    });
    response.json(result);
  } catch (error) {
    const statusCode = error.statusCode === 503 ? 503 : 502;
    response.status(statusCode).json({
      authenticated: false,
      error: error.message,
    });
  }
}
