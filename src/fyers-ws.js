const FYERS_HSM_WS_URL = 'wss://socket.fyers.in/hsm/v1-5/prod';

const INDEX_NAME_MAP = {
  'NSE:NIFTY50-INDEX': 'Nifty 50',
  'NSE:NIFTYBANK-INDEX': 'Nifty Bank',
  'NSE:FINNIFTY-INDEX': 'Nifty Fin Service',
  'NSE:MIDCPNIFTY-INDEX': 'NIFTY MID SELECT',
  'NSE:NIFTYMIDSELECT-INDEX': 'NIFTY MID SELECT',
  'NSE:INDIAVIX-INDEX': 'India VIX',
  'NSE:NIFTYNEXT50-INDEX': 'Nifty Next 50',
  'NSE:NIFTY100-INDEX': 'Nifty 100',
  'NSE:NIFTY200-INDEX': 'Nifty 200',
  'NSE:NIFTY500-INDEX': 'Nifty 500',
  'NSE:NIFTYIT-INDEX': 'Nifty IT',
  'NSE:NIFTYAUTO-INDEX': 'Nifty Auto',
  'NSE:NIFTYPHARMA-INDEX': 'Nifty Pharma',
  'NSE:NIFTYFMCG-INDEX': 'Nifty FMCG',
  'NSE:NIFTYMETAL-INDEX': 'Nifty Metal',
  'NSE:NIFTYREALTY-INDEX': 'Nifty Realty',
  'NSE:NIFTYENERGY-INDEX': 'Nifty Energy',
  'NSE:NIFTYPSUBANK-INDEX': 'Nifty PSU Bank',
  'NSE:NIFTYPVTBANK-INDEX': 'Nifty Pvt Bank',
  'BSE:SENSEX-INDEX': 'SENSEX',
  'BSE:BANKEX-INDEX': 'BANKEX',
};

const SEGMENT_PREFIX_MAP = {
  1010: 'nse_cm',
  1011: 'nse_fo',
  1012: 'nse_cd',
  1120: 'mcx_fo',
  1210: 'bse_cm',
  1211: 'bse_fo',
};

class ByteBuilder {
  constructor(size) {
    this.data = new Uint8Array(size);
    this.pos = 2;
  }
  appendByte(v) {
    this.data[this.pos++] = v & 0xff;
  }
  appendShort(v) {
    this.data[this.pos++] = (v >> 8) & 0xff;
    this.data[this.pos++] = v & 0xff;
  }
  appendInt(v) {
    this.data[this.pos++] = (v >> 24) & 0xff;
    this.data[this.pos++] = (v >> 16) & 0xff;
    this.data[this.pos++] = (v >> 8) & 0xff;
    this.data[this.pos++] = v & 0xff;
  }
  appendString(str) {
    for (let i = 0; i < str.length; i += 1) {
      this.data[this.pos++] = str.charCodeAt(i) & 0xff;
    }
  }
  appendBytes(arr) {
    for (let i = 0; i < arr.length; i += 1) {
      this.data[this.pos++] = arr[i];
    }
  }
  build() {
    const len = this.pos - 2;
    this.data[0] = (len >> 8) & 0xff;
    this.data[1] = len & 0xff;
    return this.data.slice(0, this.pos);
  }
}

function buildConnectionPacket(auth, mode = 'F') {
  const src = 'JS_API';
  const b = new ByteBuilder(auth.length + src.length + 24);
  b.appendByte(1); // CONNECTION_TYPE
  b.appendByte(4);
  b.appendByte(1);
  b.appendShort(auth.length);
  b.appendString(auth);
  b.appendByte(2);
  b.appendShort(1);
  b.appendByte(mode.charCodeAt(0));
  b.appendByte(3);
  b.appendShort(1);
  b.appendByte(1);
  b.appendByte(4);
  b.appendShort(src.length);
  b.appendString(src);
  return b.build();
}

function buildFullModeChannelPacket() {
  // Enables FULL mode (0x46) on channel 11 (bit 1 << 11 = 0x0800)
  return new Uint8Array([
    0x00, 0x11, 0x0c, 0x02, 0x01, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x08, 0x00, 0x02,
    0x00, 0x01, 0x46,
  ]);
}

function buildSubscribePacket(hsmTopic, channel = 11) {
  const topics = [hsmTopic];
  let payloadLen = 2;
  for (const t of topics) payloadLen += t.length + 1;
  const arr = new Uint8Array(payloadLen);
  let p = 0;
  arr[p++] = (topics.length >> 8) & 0xff;
  arr[p++] = topics.length & 0xff;
  for (const t of topics) {
    arr[p++] = t.length & 0xff;
    for (let i = 0; i < t.length; i += 1) arr[p++] = t.charCodeAt(i) & 0xff;
  }

  const b = new ByteBuilder(arr.length + 16);
  b.appendByte(4); // SUBSCRIBE_TYPE
  b.appendByte(2);
  b.appendByte(1);
  b.appendShort(arr.length);
  b.appendBytes(arr);
  b.appendByte(2);
  b.appendShort(1);
  b.appendByte(channel);
  return b.build();
}

function buildAckPacket(ackNum) {
  const b = new ByteBuilder(12);
  b.appendByte(3); // ACK_TYPE
  b.appendByte(1);
  b.appendByte(1);
  b.appendShort(4);
  b.appendInt(ackNum);
  return b.build();
}

function readUint(bytes, offset, len) {
  let val = 0;
  for (let i = 0; i < len; i += 1) {
    val = val * 256 + bytes[offset + i];
  }
  return val;
}

function readInt32(bytes, offset) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset + offset, 4);
  return dv.getInt32(0, false);
}

async function resolveHsmTopic(auth, symbol) {
  if (symbol.endsWith('-INDEX')) {
    const exch = symbol.startsWith('BSE:') ? 'bse_cm' : 'nse_cm';
    const mapped = INDEX_NAME_MAP[symbol] || symbol.split(':')[1].replace(/-INDEX$/, '');
    return `if|${exch}|${mapped}`;
  }

  const res = await fetch('/fyers-api/data/symbol-token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: auth,
    },
    body: JSON.stringify({ symbols: [symbol] }),
  });
  if (!res.ok) {
    throw new Error(`symbol-token HTTP ${res.status}`);
  }
  const json = await res.json();
  const rawTok = json?.validSymbol?.[symbol];
  if (!rawTok) {
    throw new Error(json?.message || `Unable to resolve HSM topic for ${symbol}`);
  }
  if (/^(sf|if|dp)\|/.test(rawTok)) return rawTok;
  const segCode = rawTok.slice(0, 4);
  const segName = SEGMENT_PREFIX_MAP[segCode] || 'nse_cm';
  const numTok = String(parseInt(rawTok.slice(10), 10));
  return `sf|${segName}|${numTok}`;
}

export function startDirectFyersWs({ auth, symbol, onTick, onStatus, onError }) {
  let stopped = false;
  let ws = null;
  let reconnectTimer = null;

  if (!auth || !auth.trim()) {
    onError?.('Missing FYERS auth token for WebSocket');
    return () => {};
  }

  const hsmTopicPromise = resolveHsmTopic(auth, symbol);

  async function connect() {
    if (stopped) return;
    let hsmTopic;
    try {
      hsmTopic = await hsmTopicPromise;
    } catch (err) {
      if (!stopped) {
        onError?.(err?.message || 'Failed to resolve FYERS symbol token');
      }
      return;
    }
    if (stopped) return;

    const topics = new Map();
    const decoder = new TextDecoder('utf-8');
    let ackCount = 0;
    let msgCounter = 0;

    try {
      ws = new WebSocket(FYERS_HSM_WS_URL);
      ws.binaryType = 'arraybuffer';
    } catch (err) {
      onError?.(err?.message || 'Failed to open FYERS WebSocket');
      return;
    }

    ws.onopen = () => {
      if (stopped) return;
      ws.send(buildConnectionPacket(auth, 'F'));
    };

    ws.onmessage = (ev) => {
      if (stopped || !(ev.data instanceof ArrayBuffer)) return;
      const bytes = new Uint8Array(ev.data);
      if (bytes.length < 3) return;

      let pos = 2; // skip packetLen
      const msgType = bytes[pos++];

      if (msgType === 1) {
        // CONNECTION_TYPE
        const fCount = bytes[pos++];
        pos += 1;
        const valLen = readUint(bytes, pos, 2);
        pos += 2;
        const stat = decoder.decode(bytes.slice(pos, pos + valLen));
        pos += valLen;

        if (fCount >= 2) {
          pos += 1;
          const ackLen = readUint(bytes, pos, 2);
          pos += 2;
          ackCount = readUint(bytes, pos, ackLen);
          pos += ackLen;
        }

        if (stat === 'K') {
          onStatus?.('connected', `FYERS WS live · ${symbol}`);
          ws.send(buildFullModeChannelPacket());
          ws.send(buildSubscribePacket(hsmTopic, 11));
        } else {
          onError?.('FYERS WebSocket auth rejected');
        }
        return;
      }

      if (msgType !== 6) return; // DATA_TYPE

      if (ackCount > 0) {
        msgCounter += 1;
        const ackNum = readUint(bytes, pos, 4);
        pos += 4;
        if (msgCounter >= ackCount) {
          ws.send(buildAckPacket(ackNum));
          msgCounter = 0;
        }
      }

      const topicCount = readUint(bytes, pos, 2);
      pos += 2;

      for (let t = 0; t < topicCount && pos < bytes.length; t += 1) {
        const respType = bytes[pos++];
        if (respType === 0x53) {
          // SNAP
          const topicId = readUint(bytes, pos, 2);
          pos += 2;
          const nameLen = bytes[pos++];
          const topicName = decoder.decode(bytes.slice(pos, pos + nameLen));
          pos += nameLen;
          const fCount = bytes[pos++];
          const fields = [];
          for (let i = 0; i < fCount; i += 1) {
            fields[i] = readInt32(bytes, pos);
            pos += 4;
          }
          pos += 2;
          const multiplier = readUint(bytes, pos, 2) || 1;
          pos += 2;
          const precision = bytes[pos++];
          const scale = multiplier * Math.pow(10, precision);

          for (let s = 0; s < 3; s += 1) {
            const sl = bytes[pos++];
            pos += sl;
          }

          const entry = {
            isIndex: topicName.startsWith('if|'),
            scale,
            fields,
          };
          topics.set(topicId, entry);
          emitTickFromEntry(entry);
        } else if (respType === 0x55 || respType === 0x4c) {
          // UPDATE or LITE
          const topicId = readUint(bytes, pos, 2);
          pos += 2;
          const entry = topics.get(topicId);
          const fCount = respType === 0x4c ? 1 : bytes[pos++];
          for (let i = 0; i < fCount; i += 1) {
            const val = readInt32(bytes, pos);
            pos += 4;
            if (entry && val !== -2147483648) {
              entry.fields[i] = val;
            }
          }
          if (entry) emitTickFromEntry(entry);
        } else {
          break;
        }
      }
    };

    function emitTickFromEntry(entry) {
      const rawLtp = entry.fields[0];
      if (!Number.isFinite(rawLtp) || rawLtp === -2147483648) return;
      const ltp = rawLtp / entry.scale;
      if (!Number.isFinite(ltp) || ltp <= 0) return;

      const rawVol = entry.isIndex ? 0 : entry.fields[1];
      const volume = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : 0;
      const rawLtt = entry.isIndex ? entry.fields[2] : entry.fields[3];
      const ts = Number.isFinite(rawLtt) && rawLtt > 1000000000 ? rawLtt : Math.floor(Date.now() / 1000);

      onTick?.({
        ltp,
        open: ltp,
        high: ltp,
        low: ltp,
        close: ltp,
        volume,
        timestampSec: ts,
      });
    }

    ws.onerror = () => {
      if (stopped) return;
      onError?.('FYERS WebSocket error');
    };

    ws.onclose = () => {
      if (stopped) return;
      onStatus?.('disconnected', 'FYERS WebSocket closed');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        if (!stopped) void connect();
      }, 4000);
    };
  }

  void connect();

  return () => {
    stopped = true;
    clearTimeout(reconnectTimer);
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close(1000, 'Stopped');
      } catch {
        // ignore
      }
      ws = null;
    }
  };
}
