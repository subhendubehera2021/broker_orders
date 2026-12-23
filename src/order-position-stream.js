import WebSocket from 'ws';

const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

export function parseStreamMessage(raw) {
  let message;
  try {
    message = JSON.parse(raw.toString());
  } catch {
    return { kind: 'raw', data: raw.toString() };
  }

  if (message?.type === 'order' || message?.type === 'position') {
    return { kind: message.type, data: message.data };
  }
  if (message?.type === 'cn' || message?.ak === 'ok') {
    return { kind: 'connection', data: message };
  }
  return { kind: 'other', data: message };
}

function websocketUrl(baseUrl) {
  const url = new URL(baseUrl);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (url.protocol === 'http:') url.protocol = 'ws:';
  else if (!['ws:', 'wss:'].includes(url.protocol)) {
    throw new Error('Kotak Neo returned an unsupported base URL protocol.');
  }
  url.pathname = '/realtime';
  url.search = '';
  url.hash = '';
  return url.toString();
}

export function startOrderPositionStream(session, { onEvent = console.log, onStatus = console.log } = {}) {
  let stopped = false;
  let socket;
  let reconnectTimer;
  let attempt = 0;

  const connect = () => {
    if (stopped) return;
    socket = new WebSocket(websocketUrl(session.baseUrl));

    socket.on('open', () => {
      attempt = 0;
      // Kotak Neo requires this exact raw (non-JSON) connection payload.
      socket.send(`{type:cn,Authorization:${session.token},Sid:${session.sid},src:WEB}`);
      onStatus('WebSocket connected; authentication payload sent.');
    });

    socket.on('message', (raw) => {
      const event = parseStreamMessage(raw);
      if (event.kind === 'order' || event.kind === 'position') {
        onEvent(event);
      } else if (event.kind === 'connection') {
        onStatus(`Kotak Neo connection acknowledgement: ${event.data.msg ?? 'received'}`);
      } else {
        onStatus(`Received non-order/position message (${event.kind}).`);
      }
    });

    socket.on('error', () => {
      // Avoid logging error objects because provider responses may contain sensitive details.
      onStatus('WebSocket error; waiting for the connection to close before reconnecting.');
    });

    socket.on('close', (code) => {
      if (stopped) return;
      attempt += 1;
      const delay = Math.min(RECONNECT_MIN_MS * (2 ** (attempt - 1)), RECONNECT_MAX_MS);
      onStatus(`WebSocket closed (${code}); reconnecting in ${delay} ms.`);
      reconnectTimer = setTimeout(connect, delay);
    });
  };

  connect();

  return () => {
    stopped = true;
    clearTimeout(reconnectTimer);
    socket?.close(1000, 'Client shutdown');
  };
}
