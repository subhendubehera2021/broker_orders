import { proxyRequest, readEnvConfig } from '../_shared.js';

export async function onRequest({ request, env }) {
  const cfg = readEnvConfig(env);
  const url = new URL(request.url);
  const strippedPath = url.pathname.replace(/^\/brinto-api/, '') || '/';
  const targetUrl = `https://trade.brinto.in${strippedPath}${url.search}`;

  return proxyRequest(request, targetUrl, {
    'x-api-key': cfg.kotakOrderApiKey,
    accept: 'application/json',
  });
}
