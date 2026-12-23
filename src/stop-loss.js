const DEFAULT_API_URL = 'https://trade.brinto.in/api/bharati/kotak-neo/options/nifty/order';
const TRIGGER_DISTANCE = 8;
const LIMIT_DISTANCE = 10;
const TICK_SIZE = 0.05;

function roundToTick(value, direction = 'nearest') {
  const ticks = value / TICK_SIZE;
  const roundedTicks = direction === 'up'
    ? Math.ceil(ticks - 1e-9)
    : direction === 'down'
      ? Math.floor(ticks + 1e-9)
      : Math.round(ticks);
  return Number((roundedTicks * TICK_SIZE).toFixed(2));
}

export function buildStopLossOrder(order) {
  const tradingSymbol = order.trdSym || order.tradingSymbol || order.sym;
  const side = String(order.trnsTp ?? order.transactionType ?? '').toUpperCase();
  const fillPrice = Number(order.avgPrc ?? order.averagePrice);
  const quantity = Number(order.fldQty ?? order.qty ?? order.quantity);
  const status = String(order.ordSt ?? order.status ?? '').toLowerCase();
  const product = order.prod ?? order.product;
  const orderType = String(order.prcTp ?? order.orderType ?? '').toUpperCase();

  if (status !== 'complete') return { skip: 'Order is not complete.' };
  if (orderType.startsWith('SL')) return { skip: 'Stop-loss orders are excluded.' };
  if (!tradingSymbol || !/^NIFTY/i.test(tradingSymbol)) return { skip: 'Not a NIFTY option order.' };
  if (!['B', 'S'].includes(side)) return { skip: 'Unknown transaction side.' };
  if (side === 'S') return { skip: 'Sell fills do not receive a stop-loss.' };
  if (!Number.isFinite(fillPrice) || fillPrice <= 0) return { skip: 'Invalid average fill price.' };
  if (!Number.isFinite(quantity) || quantity <= 0) return { skip: 'Invalid filled quantity.' };
  if (!product) return { skip: 'Missing product type.' };

  const transactionType = 'S';
  const triggerRaw = fillPrice - TRIGGER_DISTANCE;
  const priceRaw = fillPrice - LIMIT_DISTANCE;
  if (triggerRaw <= 0) return { skip: 'Calculated stop trigger must be above zero.' };
  if (priceRaw <= 0) return { skip: 'Calculated stop limit price must be above zero.' };

  const triggerPrice = roundToTick(triggerRaw, 'down');
  const price = roundToTick(priceRaw, 'down');

  return {
    payload: {
      tradingSymbol,
      transactionType,
      quantity: String(quantity),
      product,
      orderType: 'SL',
      price: price.toFixed(2),
      triggerPrice: triggerPrice.toFixed(2),
      validity: 'DAY',
    },
  };
}

export function createStopLossHandler({
  apiKey,
  fetchImpl = fetch,
  apiUrl = DEFAULT_API_URL,
  onStatus = console.log,
} = {}) {
  if (!apiKey?.trim()) throw new Error('Missing required environment variable: SL_API_KEY');
  const attemptedOrders = new Set();

  return async function handleOrder(order) {
    const orderId = order.nOrdNo ?? order.orderId;
    const id = orderId == null ? '' : String(orderId);
    if (!id) {
      onStatus('Skipped completed order without an order ID.');
      return;
    }
    if (attemptedOrders.has(id)) return;

    const result = buildStopLossOrder(order);
    if (result.skip) {
      if (String(order.ordSt ?? order.status ?? '').toLowerCase() === 'complete') {
        onStatus(`No stop-loss for order ${id}: ${result.skip}`);
      }
      return;
    }

    // Mark before sending to avoid duplicate stop orders if the stream repeats a fill update.
    attemptedOrders.add(id);
    try {
      const response = await fetchImpl(apiUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'x-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(result.payload),
        signal: AbortSignal.timeout(15_000),
      });

      if (!response.ok) {
        onStatus(`Stop-loss API rejected order ${id} (HTTP ${response.status}); not retrying automatically.`);
        return;
      }
      onStatus(`Stop-loss request accepted for filled order ${id}.`);
    } catch {
      // A network timeout can occur after the API accepted the order; don't auto-retry and risk duplicates.
      onStatus(`Stop-loss request outcome is unknown for order ${id}; check the broker order book before retrying.`);
    }
  };
}
