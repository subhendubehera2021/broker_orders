import { jsonResponse, loadFyersSymbols } from './_shared.js';

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim().toUpperCase();
  const category = (url.searchParams.get('category') || 'All').trim();
  const all = await loadFyersSymbols();

  if (category === 'Options') {
    const underlyings = new Map();
    for (const item of all) {
      if (item.category !== 'Options') continue;
      const root = item.shortName.toUpperCase();
      if (q && !root.includes(q) && !item.description.toUpperCase().includes(q)) continue;
      if (underlyings.has(root)) continue;

      let chainSymbol = '';
      if (root === 'NIFTY') chainSymbol = 'NSE:NIFTY50-INDEX';
      else if (root === 'BANKNIFTY') chainSymbol = 'NSE:NIFTYBANK-INDEX';
      else if (root === 'FINNIFTY') chainSymbol = 'NSE:FINNIFTY-INDEX';
      else if (root === 'MIDCPNIFTY') chainSymbol = 'NSE:MIDCPNIFTY-INDEX';
      else if (root === 'SENSEX') chainSymbol = 'BSE:SENSEX-INDEX';
      else if (root === 'BANKEX') chainSymbol = 'BSE:BANKEX-INDEX';
      else {
        const match = all.find(
          (x) =>
            x.shortName.toUpperCase() === root &&
            (x.category === 'Futures' || x.category === 'Stocks' || x.category === 'Indices'),
        );
        chainSymbol = match ? match.symbol : item.symbol;
      }

      underlyings.set(root, {
        symbol: chainSymbol,
        shortName: root,
        description: `${root} Options`,
        exchange: item.exchange,
        category: 'Options',
      });
      if (underlyings.size >= 40) break;
    }

    const items = Array.from(underlyings.values());
    if (q) {
      items.sort((a, b) => {
        const aStart = a.shortName.startsWith(q) ? 0 : 1;
        const bStart = b.shortName.startsWith(q) ? 0 : 1;
        return aStart - bStart || a.shortName.length - b.shortName.length;
      });
    }
    return jsonResponse({ items });
  }

  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const filtered = [];
  for (const item of all) {
    if (category !== 'All' && item.category !== category) continue;
    if (tokens.length > 0) {
      const haystack = `${item.symbol} ${item.description} ${item.shortName}`.toUpperCase();
      if (!tokens.every((tok) => haystack.includes(tok))) continue;
    }
    filtered.push(item);
    if (filtered.length >= 250) break;
  }

  if (q) {
    filtered.sort((a, b) => {
      const aExact = a.shortName.toUpperCase().startsWith(q) ? 0 : 1;
      const bExact = b.shortName.toUpperCase().startsWith(q) ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      return a.symbol.length - b.symbol.length;
    });
  }

  return jsonResponse({ items: filtered.slice(0, 60) });
}
