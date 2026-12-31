import { readEnvConfig } from './_shared.js';

export function onRequestGet({ request, env }) {
  const cfg = readEnvConfig(env);
  const url = new URL(request.url);
  const token = (url.searchParams.get('token') || cfg.neoToken).trim();
  const sid = (url.searchParams.get('sid') || cfg.neoSid).trim();

  const encoder = new TextEncoder();
  const formatSse = (event, payload) =>
    encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);

  if (!token || !sid) {
    return new Response(
      formatSse('kotak_error', {
        message: 'Set NEO_TOKEN & NEO_SID in Cloudflare Runtime variables or connect in Kotak Neo modal',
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
      controller.enqueue(encoder.encode(':ok\n\n'));
      controller.enqueue(
        formatSse('status', {
          status: 'connected',
          message: 'Kotak Neo API connected (Cloudflare Runtime)',
        }),
      );

      while (!closed) {
        await new Promise((r) => setTimeout(r, 15000));
        if (!closed) {
          controller.enqueue(encoder.encode(':heartbeat\n\n'));
        }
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
