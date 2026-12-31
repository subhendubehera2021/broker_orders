import { onRequestGet as getFyersConfig } from '../functions/fyers-config.js';
import { onRequestGet as getKotakConfig } from '../functions/kotak-order-config.js';
import { onRequestGet as getSymbolInfo } from '../functions/fyers-symbol-info.js';
import { onRequestGet as searchSymbols } from '../functions/fyers-search.js';
import { onRequestGet as streamFyers } from '../functions/fyers-stream.js';
import { onRequestGet as streamKotak } from '../functions/kotak-order-stream.js';
import { onRequest as proxyFyers } from '../functions/fyers-api/[[path]].js';
import { onRequest as proxyKotak } from '../functions/kotak-trade/[[path]].js';
import { onRequest as proxyBrinto } from '../functions/brinto-api/[[path]].js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const context = { request, env, ctx };

    if (path === '/fyers-config') return getFyersConfig(context);
    if (path === '/kotak-order-config') return getKotakConfig(context);
    if (path === '/fyers-symbol-info') return getSymbolInfo(context);
    if (path === '/fyers-search') return searchSymbols(context);
    if (path === '/fyers-stream') return streamFyers(context);
    if (path === '/kotak-order-stream') return streamKotak(context);
    if (path.startsWith('/fyers-api/')) return proxyFyers(context);
    if (path.startsWith('/kotak-trade/')) return proxyKotak(context);
    if (path.startsWith('/brinto-api/')) return proxyBrinto(context);

    return env.ASSETS.fetch(request);
  },
};
