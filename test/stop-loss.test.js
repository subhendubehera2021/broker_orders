import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStopLossOrder, createStopLossHandler } from '../src/stop-loss.js';

const sampleBuyFill = {
  nOrdNo: 'order-1',
  ordSt: 'complete',
  avgPrc: '200.25',
  qty: 65,
  fldQty: 65,
  trdSym: 'NIFTY26D2225700CE',
  trnsTp: 'B',
  prcTp: 'MKT',
  prod: 'NRML',
};

test('creates a sell SL trigger 8 and limit 10 points below a buy fill', () => {
  assert.deepEqual(buildStopLossOrder(sampleBuyFill), {
    payload: {
      tradingSymbol: 'NIFTY26D2225700CE',
      transactionType: 'S',
      quantity: '65',
      product: 'NRML',
      orderType: 'SL',
      price: '190.25',
      triggerPrice: '192.25',
      validity: 'DAY',
    },
  });
});

test('does not create an SL for a sell fill', () => {
  const result = buildStopLossOrder({
    ...sampleBuyFill,
    trnsTp: 'S',
    avgPrc: '200.25',
  });
  assert.equal(result.skip, 'Sell fills do not receive a stop-loss.');
});

test('ignores incomplete, existing SL, and non-NIFTY orders', () => {
  assert.equal(buildStopLossOrder({ ...sampleBuyFill, ordSt: 'open' }).skip, 'Order is not complete.');
  assert.equal(buildStopLossOrder({ ...sampleBuyFill, prcTp: 'SL' }).skip, 'Stop-loss orders are excluded.');
  assert.equal(buildStopLossOrder({ ...sampleBuyFill, trdSym: 'BANKNIFTY26D2225700CE' }).skip, 'Not a NIFTY option order.');
});

test('submits at most one stop-loss request per completed order ID', async () => {
  const requests = [];
  const handler = createStopLossHandler({
    apiKey: 'test-key',
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, status: 200 };
    },
    onStatus: () => {},
  });

  await handler(sampleBuyFill);
  await handler(sampleBuyFill);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.method, 'POST');
  assert.equal(requests[0].options.headers['x-api-key'], 'test-key');
  assert.deepEqual(JSON.parse(requests[0].options.body), buildStopLossOrder(sampleBuyFill).payload);
});
