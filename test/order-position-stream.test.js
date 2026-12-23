import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStreamMessage } from '../src/order-position-stream.js';

test('parses order update messages', () => {
  const input = JSON.stringify({ type: 'order', data: { nOrdNo: '123', ordSt: 'complete' } });
  assert.deepEqual(parseStreamMessage(input), {
    kind: 'order',
    data: { nOrdNo: '123', ordSt: 'complete' },
  });
});

test('parses position update messages', () => {
  const input = JSON.stringify({ type: 'position', data: { sym: 'ABC', flBuyQty: '1' } });
  assert.deepEqual(parseStreamMessage(input), {
    kind: 'position',
    data: { sym: 'ABC', flBuyQty: '1' },
  });
});

test('preserves unrecognized and non-JSON messages', () => {
  assert.deepEqual(parseStreamMessage('{"type":"unknown"}'), {
    kind: 'other',
    data: { type: 'unknown' },
  });
  assert.deepEqual(parseStreamMessage('heartbeat'), { kind: 'raw', data: 'heartbeat' });
});
