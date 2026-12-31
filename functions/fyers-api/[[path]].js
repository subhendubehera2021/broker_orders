import { proxyRequest, readEnvConfig } from '../_shared.js';

export async function onRequest({ request, env }) {
  const cfg = readEnvConfig(env);
  const url = new URL(request.url);
  const strippedPath = url.pathname.replace(/^\/fyers-api/, '') || '/';
  const targetUrl = `${cfg.fyersBaseUrl}${strippedPath}${url.search}`;

  const extraHeaders = {};
  if (!request.headers.get('authorization') && cfg.fyersAuth) {
    extraHeaders.Authorization = cfg.fyersAuth;
  }

  return proxyRequest(request, targetUrl, extraHeaders);
}
