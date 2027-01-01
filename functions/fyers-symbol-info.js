import { jsonResponse, loadFyersSymbols } from './_shared.js';

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const symbol = (url.searchParams.get('symbol') || '').trim().toUpperCase();
  const all = await loadFyersSymbols();
  const found = all.find((item) => item.symbol.toUpperCase() === symbol);
  return jsonResponse({
    symbol,
    lotSize: found?.lotSize || 1,
    neosymbol: found?.neosymbol || '',
  });
}
