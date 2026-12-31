import { jsonResponse, readEnvConfig } from './_shared.js';

export function onRequestGet({ env }) {
  const cfg = readEnvConfig(env);
  return jsonResponse({
    configured: Boolean(cfg.neoToken && cfg.neoSid),
    baseUrl: cfg.neoBaseUrl,
  });
}
