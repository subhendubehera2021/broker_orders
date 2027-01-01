import { jsonResponse, readEnvConfig } from './_shared.js';

export function onRequestGet({ env }) {
  const cfg = readEnvConfig(env);
  return jsonResponse({
    configured: Boolean(cfg.neoToken && cfg.neoSid),
    token: cfg.neoToken,
    sid: cfg.neoSid,
    marketToken: cfg.neoMarketToken,
    baseUrl: cfg.neoBaseUrl,
  });
}
