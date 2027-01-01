import { jsonResponse, readEnvConfig } from './_shared.js';

export function onRequestGet({ env }) {
  const cfg = readEnvConfig(env);
  return jsonResponse({
    configured: Boolean(cfg.fyersAuth),
    auth: cfg.fyersAuth,
    symbol: cfg.fyersSymbol,
    baseUrl: cfg.fyersBaseUrl,
  });
}
