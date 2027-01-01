import { readEnvConfig } from './_shared.js';

export async function onRequestGet({ request, env }) {
  const cfg = readEnvConfig(env);
  const url = new URL(request.url);
  const symbol = (url.searchParams.get('symbol') || cfg.fyersSymbol).trim();
  const auth = (url.searchParams.get('auth') || cfg.fyersAuth).trim();

  const encoder = new TextEncoder();
  const formatSse = (event, payload) =>
    encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);

  if (!auth) {
    return new Response(
      formatSse('fyers_error', {
        message: 'Missing FYERS_TOKEN in Cloudflare Runtime variables',
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
        },
      },
    );
  }

  let closed = false;
  request.signal?.addEventListener('abort', () => {
    closed = true;
  });

  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(encoder.encode('retry: 1000\n:ok\n\n'));
      controller.enqueue(
        formatSse('status', {
          status: 'connected',
          message: `Connected (Cloudflare live quote feed) · ${symbol}`,
        }),
      );

      // Cap polls per invocation well below Cloudflare's 50-subrequest limit;
      // EventSource automatically reconnects via `retry: 1000`.
      for (let i = 0; i < 25 && !closed; i += 1) {
        try {
          const quoteRes = await fetch(
            `${cfg.fyersBaseUrl}/data/quotes?symbols=${encodeURIComponent(symbol)}`,
            { headers: { Authorization: auth } },
          );
          if (!quoteRes.ok) {
            const errText = await quoteRes.text();
            controller.enqueue(
              formatSse('fyers_error', {
                message: `FYERS quotes HTTP ${quoteRes.status}: ${errText.slice(0, 100)}`,
              }),
            );
            break;
          }
          const data = await quoteRes.json();
          if (data?.s === 'error') {
            controller.enqueue(
              formatSse('fyers_error', {
                message: data.message || 'FYERS quotes error',
              }),
            );
            break;
          }
          const q = data?.d?.[0]?.v;
          if (q && Number.isFinite(Number(q.lp))) {
            const ltp = Number(q.lp);
            controller.enqueue(
              formatSse('tick', {
                symbol,
                ltp,
                open: Number(q.open_price) || ltp,
                high: Number(q.high_price) || ltp,
                low: Number(q.low_price) || ltp,
                close: ltp,
                volume: Number(q.volume) || 0,
                timestampSec: Number(q.tt) || Math.floor(Date.now() / 1000),
              }),
            );
          }
        } catch (err) {
          controller.enqueue(
            formatSse('fyers_error', {
              message: err?.message || 'Cloudflare quote stream error',
            }),
          );
          break;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      try {
        controller.close();
      } catch {
        // already closed
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
}
