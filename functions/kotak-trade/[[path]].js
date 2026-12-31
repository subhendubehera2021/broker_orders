import { proxyRequest, readEnvConfig } from '../_shared.js';

export async function onRequest({ request, env }) {
  const cfg = readEnvConfig(env);
  const url = new URL(request.url);
  const strippedPath = url.pathname.replace(/^\/kotak-trade/, '') || '/';

  const customBase = request.headers.get('x-kotak-base-url');
  const baseUrl =
    customBase && /^https?:\/\//i.test(customBase)
      ? customBase.replace(/\/+$/, '')
      : cfg.neoBaseUrl;

  const targetUrl = `${baseUrl}${strippedPath}${url.search}`;
  const extraHeaders = {
    'neo-fin-key': 'neotradeapi',
  };
  if (!request.headers.get('auth') && cfg.neoToken) {
    extraHeaders.Auth = cfg.neoToken;
  }
  if (!request.headers.get('sid') && cfg.neoSid) {
    extraHeaders.Sid = cfg.neoSid;
  }

  return proxyRequest(request, targetUrl, extraHeaders);
}
