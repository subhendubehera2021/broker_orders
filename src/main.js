import './style.css';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
} from 'lightweight-charts';
import { DrawingManager } from 'lightweight-charts-drawing';
import {
  TIMEFRAME_SECONDS,
  calculateBollingerBands,
  calculateEMA,
  calculateSMA,
  calculateVWAP,
} from './data.js';
import {
  FYERS_PRESETS,
  applyTickToBars,
  buildFyersAuth,
  fetchFyersOptionChain,
  startFyersFeed,
} from './fyers-feed.js';
import {
  cancelKotakOrder,
  fetchKotakOrders,
  fetchKotakPositions,
  placeBrintoKotakOrder,
  placeKotakOrder,
  startKotakOrderStream,
} from './kotak-orders.js';
import { TradeOverlaysPrimitive } from './trade-overlays.js';

const THEMES = {
  dark: {
    background: '#000000',
    textColor: '#787b86',
    gridColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: '#222228',
    crosshairLabel: '#2a2e39',
  },
  light: {
    background: '#ffffff',
    textColor: '#131722',
    gridColor: 'rgba(224, 227, 235, 0.85)',
    borderColor: '#e0e3eb',
    crosshairLabel: '#4c525e',
  },
};

const state = {
  timeframe: '15m',
  chartType: 'candlestick',
  theme: 'dark',
  showVolume: false,
  showSma: false,
  showEma: false,
  showBb: false,
  showVwap: false,
  scaleMode: 'normal',
  activeTool: 'crosshair',
  magnetMode: false,
  keepDrawing: false,
  lockDrawings: false,
  hideDrawings: false,
  pendingPoint: null,
  priceLines: [],
  isLive: true,
  symbol: 'MCX:CRUDEOIL27JANFUT',
  lotSize: 1,
  auth: '',
  envConfigured: false,
  stopFeed: null,
  bars: [],
};

const chartContainer = document.getElementById('chart-container');
const symbolPillBtn = document.getElementById('symbol-pill-btn');
const symbolPillLabel = document.getElementById('symbol-pill-label');
const symbolSearchModal = document.getElementById('symbol-search-modal');
const symbolSearchInput = document.getElementById('symbol-search-input');
const symbolSearchClear = document.getElementById('symbol-search-clear');
const symbolSearchClose = document.getElementById('symbol-search-close');
const symbolSearchResults = document.getElementById('symbol-search-results');
const searchCategories = document.getElementById('search-categories');
const searchListView = document.getElementById('search-list-view');
const optionsChainView = document.getElementById('options-chain-view');
const ocBackBtn = document.getElementById('oc-back-btn');
const ocCloseBtn = document.getElementById('oc-close-btn');
const ocTitleEl = document.getElementById('oc-title');
const ocExpiriesEl = document.getElementById('oc-expiries');
const ocRowsEl = document.getElementById('oc-rows');
const priceChangeEl = document.getElementById('price-change');
const legendSymbolEl = document.getElementById('legend-symbol');
const legendOEl = document.getElementById('legend-o');
const legendHEl = document.getElementById('legend-h');
const legendLEl = document.getElementById('legend-l');
const legendCEl = document.getElementById('legend-c');
const legendVEl = document.getElementById('legend-v');
const hoverPlusBtn = document.getElementById('hover-plus-btn');
const plusMenuEl = document.getElementById('plus-menu');

const sellPriceEl = document.getElementById('sell-price');
const buyPriceEl = document.getElementById('buy-price');
const orderQtyEl = document.getElementById('order-qty');
const quickSellBtn = document.getElementById('quick-sell-btn');
const quickBuyBtn = document.getElementById('quick-buy-btn');

const chartTypeBtn = document.getElementById('chart-type-btn');
const chartTypeMenu = document.getElementById('chart-type-menu');
const quickSymbolBtn = document.getElementById('quick-symbol-btn');
const tfDropdownBtn = document.getElementById('tf-dropdown-btn');
const tfPopover = document.getElementById('tf-popover');
const tfSearchInput = document.getElementById('tf-search-input');
const tfSectionsEl = document.getElementById('tf-sections');
const indicatorsBtn = document.getElementById('indicators-btn');
const indicatorsMenu = document.getElementById('indicators-menu');
const quickAlertBtn = document.getElementById('quick-alert-btn');
const undoBtn = document.getElementById('undo-btn');
const redoBtn = document.getElementById('redo-btn');

const toggleVolBtn = document.getElementById('toggle-volume');
const toggleSmaBtn = document.getElementById('toggle-sma');
const toggleEmaBtn = document.getElementById('toggle-ema');
const toggleBbBtn = document.getElementById('toggle-bb');
const toggleVwapBtn = document.getElementById('toggle-vwap');
const toggleLogBtn = document.getElementById('toggle-log');
const togglePctBtn = document.getElementById('toggle-pct');
const toggleLiveBtn = document.getElementById('toggle-live');
const liveLabelEl = document.getElementById('live-label');
const fitBtn = document.getElementById('fit-btn');
const screenshotBtn = document.getElementById('screenshot-btn');
const fullscreenBtn = document.getElementById('fullscreen-btn');
const rightPanel = document.getElementById('right-panel');
const panelWatchlistEl = document.getElementById('panel-watchlist');
const panelObjectsEl = document.getElementById('panel-objects');
const railWatchlistBtn = document.getElementById('rail-watchlist-btn');
const railObjectsBtn = document.getElementById('rail-objects-btn');
const utcClockEl = document.getElementById('utc-clock');
const zoomInBtn = document.getElementById('zoom-in-btn');
const magnetBtn = document.getElementById('magnet-btn');
const keepDrawingBtn = document.getElementById('keep-drawing-btn');
const lockDrawingsBtn = document.getElementById('lock-drawings-btn');
const hideDrawingsBtn = document.getElementById('hide-drawings-btn');
const clearDrawingsBtn = document.getElementById('clear-drawings-btn');
const brokerPanel = document.getElementById('broker-panel');
const brokerToggleBtn = document.getElementById('broker-toggle-btn');
const brokerChevron = document.getElementById('broker-chevron');
const brokerBody = document.getElementById('broker-body');
const kotakDot = document.getElementById('kotak-dot');
const kotakStatusLabel = document.getElementById('kotak-status-label');
const brokerUnrealizedEl = document.getElementById('broker-unrealized');
const brokerRealizedEl = document.getElementById('broker-realized');
const kotakConnectBtn = document.getElementById('kotak-connect-btn');
const kotakRefreshBtn = document.getElementById('kotak-refresh-btn');
const posCountEl = document.getElementById('pos-count');
const ordCountEl = document.getElementById('ord-count');
const positionsTbody = document.getElementById('positions-tbody');
const ordersTbody = document.getElementById('orders-tbody');
const kotakActivityLog = document.getElementById('kotak-activity-log');
const kotakModal = document.getElementById('kotak-modal');
const kotakClose = document.getElementById('kotak-close');
const kotakForm = document.getElementById('kotak-form');
const kotakTokenEl = document.getElementById('kotak-token');
const kotakSidEl = document.getElementById('kotak-sid');
const kotakBaseUrlEl = document.getElementById('kotak-baseurl');
const kotakModalStatus = document.getElementById('kotak-modal-status');
const kotakDisconnectBtn = document.getElementById('kotak-disconnect-btn');
const drawingActionBar = document.getElementById('drawing-action-bar');
const dabColorInput = document.getElementById('dab-color-input');
const dabColorBar = document.getElementById('dab-color-bar');
const dabWidthBtn = document.getElementById('dab-width-btn');
const dabWidthLabel = document.getElementById('dab-width-label');
const dabStyleBtn = document.getElementById('dab-style-btn');
const dabStyleLabel = document.getElementById('dab-style-label');
const dabAlertBtn = document.getElementById('dab-alert-btn');
const dabLockBtn = document.getElementById('dab-lock-btn');
const dabHideBtn = document.getElementById('dab-hide-btn');
const dabDeleteBtn = document.getElementById('dab-delete-btn');
const linesToolBtn = document.getElementById('lines-tool-btn');
const linesPopover = document.getElementById('lines-popover');
const themeBtn = document.getElementById('theme-btn');

const fyersBtn = document.getElementById('fyers-btn');
const fyersDot = document.getElementById('fyers-dot');
const fyersBtnLabel = document.getElementById('fyers-btn-label');
const fyersModal = document.getElementById('fyers-modal');
const fyersClose = document.getElementById('fyers-close');
const fyersForm = document.getElementById('fyers-form');
const fyersAppIdEl = document.getElementById('fyers-appid');
const fyersTokenEl = document.getElementById('fyers-token');
const fyersSymbolEl = document.getElementById('fyers-symbol');
const fyersStatusMsg = document.getElementById('fyers-status-msg');
const fyersDisconnectBtn = document.getElementById('fyers-disconnect');
const fyersPresetsEl = document.getElementById('fyers-presets');

const istTimeFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const istDateTimeFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const chart = createChart(chartContainer, {
  layout: {
    background: { type: ColorType.Solid, color: THEMES.dark.background },
    textColor: THEMES.dark.textColor,
    fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  localization: {
    timeFormatter: (time) => {
      if (typeof time === 'number') {
        return istDateTimeFmt.format(new Date(time * 1000));
      }
      return String(time);
    },
  },
  grid: {
    vertLines: { color: THEMES.dark.gridColor, style: LineStyle.Dotted },
    horzLines: { color: THEMES.dark.gridColor, style: LineStyle.Dotted },
  },
  crosshair: {
    mode: CrosshairMode.Normal,
    vertLine: {
      style: LineStyle.Dashed,
      color: 'rgba(255, 255, 255, 0.35)',
      labelBackgroundColor: THEMES.dark.crosshairLabel,
    },
    horzLine: {
      style: LineStyle.Dashed,
      color: 'rgba(255, 255, 255, 0.35)',
      labelBackgroundColor: THEMES.dark.crosshairLabel,
    },
  },
  rightPriceScale: {
    borderColor: THEMES.dark.borderColor,
    autoScale: true,
    scaleMargins: { top: 0.1, bottom: 0.2 },
  },
  timeScale: {
    borderColor: THEMES.dark.borderColor,
    timeVisible: true,
    secondsVisible: false,
    tickMarkFormatter: (time) => {
      if (typeof time === 'number') {
        return istTimeFmt.format(new Date(time * 1000));
      }
      return '';
    },
  },
});

let mainSeries = null;
let drawingManager = null;
const volumeSeries = chart.addSeries(HistogramSeries, {
  priceFormat: { type: 'volume' },
  priceScaleId: 'volume',
});
chart.priceScale('volume').applyOptions({
  scaleMargins: { top: 0.82, bottom: 0 },
});

const smaSeries = chart.addSeries(LineSeries, {
  color: '#f59e0b',
  lineWidth: 2,
  priceLineVisible: false,
  lastValueVisible: true,
  title: 'SMA 20',
});

const emaSeries = chart.addSeries(LineSeries, {
  color: '#a855f7',
  lineWidth: 2,
  priceLineVisible: false,
  lastValueVisible: true,
  title: 'EMA 50',
});

const bbUpperSeries = chart.addSeries(LineSeries, {
  color: 'rgba(41, 98, 255, 0.7)',
  lineWidth: 1,
  priceLineVisible: false,
  lastValueVisible: false,
  title: 'BB Upper',
});

const bbBasisSeries = chart.addSeries(LineSeries, {
  color: 'rgba(41, 98, 255, 0.45)',
  lineWidth: 1,
  lineStyle: LineStyle.Dotted,
  priceLineVisible: false,
  lastValueVisible: false,
  title: 'BB Basis',
});

const bbLowerSeries = chart.addSeries(LineSeries, {
  color: 'rgba(41, 98, 255, 0.7)',
  lineWidth: 1,
  priceLineVisible: false,
  lastValueVisible: false,
  title: 'BB Lower',
});

const vwapSeries = chart.addSeries(LineSeries, {
  color: '#ec4899',
  lineWidth: 2,
  priceLineVisible: false,
  lastValueVisible: true,
  title: 'VWAP',
});

function formatPrice(value) {
  return Number(value).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function resetLegendAndTicker() {
  legendSymbolEl.textContent = `${state.symbol} · ${state.timeframe} · FYERS`;
  for (const el of [legendOEl, legendHEl, legendLEl, legendCEl, legendVEl]) {
    el.textContent = '--';
    el.classList.remove('up', 'down');
  }
  sellPriceEl.textContent = '--';
  buyPriceEl.textContent = '--';
  priceChangeEl.textContent = '--';
  priceChangeEl.classList.remove('up', 'down');
  priceChangeEl.classList.add('neutral');
}

function updateLegend(bar) {
  if (!bar) return;
  const isUp = bar.close >= bar.open;
  const cls = isUp ? 'up' : 'down';

  legendSymbolEl.textContent = `${state.symbol} · ${state.timeframe} · FYERS`;
  legendOEl.textContent = formatPrice(bar.open);
  legendHEl.textContent = formatPrice(bar.high);
  legendLEl.textContent = formatPrice(bar.low);
  legendCEl.textContent = formatPrice(bar.close);
  legendVEl.textContent = bar.volume.toLocaleString();

  for (const el of [legendOEl, legendHEl, legendLEl, legendCEl]) {
    el.classList.remove('up', 'down');
    el.classList.add(cls);
  }
}

function updateHeaderTicker() {
  if (state.bars.length === 0) return;
  const first = state.bars[0];
  const last = state.bars[state.bars.length - 1];
  const diff = last.close - first.open;
  const pct = first.open ? (diff / first.open) * 100 : 0;
  const sign = diff >= 0 ? '+' : '';

  const formattedClose = last.close.toFixed(2);
  sellPriceEl.textContent = formattedClose;
  buyPriceEl.textContent = formattedClose;
  priceChangeEl.textContent = `${sign}${formatPrice(diff)} (${sign}${pct.toFixed(2)}%)`;
  priceChangeEl.classList.remove('up', 'down', 'neutral');
  priceChangeEl.classList.add(diff >= 0 ? 'up' : 'down');
}

class CountdownPriceAxisView {
  constructor(source) {
    this._source = source;
  }

  coordinate() {
    const { series, bars } = this._source;
    if (!series || bars.length === 0) return -10000;
    const y = series.priceToCoordinate(bars[bars.length - 1].close);
    if (y === null || !Number.isFinite(y)) return -10000;
    return y + 19;
  }

  text() {
    return this._source.countdownText;
  }

  textColor() {
    return '#ffffff';
  }

  backColor() {
    const { chartType, bars } = this._source;
    if ((chartType === 'candlestick' || chartType === 'bar') && bars.length > 0) {
      const last = bars[bars.length - 1];
      return last.close >= last.open ? '#089981' : '#f23645';
    }
    return '#2962ff';
  }

  visible() {
    return Boolean(this._source.series && this._source.bars.length > 0);
  }
}

class CountdownAxisPrimitive {
  constructor() {
    this.series = null;
    this.bars = [];
    this.chartType = 'candlestick';
    this.countdownText = '--:--';
    this._requestUpdate = null;
    this._axisView = new CountdownPriceAxisView(this);
  }

  attached({ series, requestUpdate }) {
    this.series = series;
    this._requestUpdate = requestUpdate;
  }

  detached() {
    this.series = null;
    this._requestUpdate = null;
  }

  priceAxisViews() {
    return [this._axisView];
  }

  refresh() {
    this._requestUpdate?.();
  }
}

const countdownPrimitive = new CountdownAxisPrimitive();
const tradeOverlaysPrimitive = new TradeOverlaysPrimitive();

function getDrawingStorageKey() {
  return `tv_drawings_${state.symbol}`;
}

function saveDrawingsToStorage() {
  if (!drawingManager) return;
  try {
    localStorage.setItem(getDrawingStorageKey(), drawingManager.exportJSON());
  } catch {
    // ignore storage quota errors
  }
}

function createMainSeries() {
  let savedJson = null;
  if (drawingManager) {
    savedJson = drawingManager.exportJSON();
    drawingManager.destroy();
    drawingManager = null;
  }
  if (mainSeries) {
    mainSeries.detachPrimitive(countdownPrimitive);
    mainSeries.detachPrimitive(tradeOverlaysPrimitive);
    chart.removeSeries(mainSeries);
  }

  if (state.chartType === 'candlestick') {
    mainSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#089981',
      downColor: '#f23645',
      borderVisible: false,
      wickUpColor: '#089981',
      wickDownColor: '#f23645',
    });
  } else if (state.chartType === 'bar') {
    mainSeries = chart.addSeries(BarSeries, {
      upColor: '#089981',
      downColor: '#f23645',
    });
  } else if (state.chartType === 'area') {
    mainSeries = chart.addSeries(AreaSeries, {
      lineColor: '#2962ff',
      topColor: 'rgba(41, 98, 255, 0.35)',
      bottomColor: 'rgba(41, 98, 255, 0.02)',
      lineWidth: 2,
    });
  } else {
    mainSeries = chart.addSeries(LineSeries, {
      color: '#2962ff',
      lineWidth: 2,
    });
  }

  countdownPrimitive.chartType = state.chartType;
  countdownPrimitive.bars = state.bars;
  mainSeries.attachPrimitive(countdownPrimitive);
  mainSeries.attachPrimitive(tradeOverlaysPrimitive);

  drawingManager = new DrawingManager(chart, mainSeries, {
    bars: () => state.bars,
    magnet: state.magnetMode ? 'weak' : 'off',
    stayInDrawingMode: state.keepDrawing,
    interactive: !state.lockDrawings,
    interval: state.timeframe,
  });
  drawingManager.setDrawingsVisible(!state.hideDrawings);

  const jsonToLoad = savedJson ?? localStorage.getItem(getDrawingStorageKey());
  if (jsonToLoad) {
    try {
      drawingManager.importJSON(jsonToLoad);
    } catch {
      // ignore invalid saved drawings
    }
  }

  drawingManager.on('tool', (kind) => {
    const active = kind || 'crosshair';
    state.activeTool = active;
    document.querySelectorAll('#drawing-toolbar [data-tool]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === active);
    });
  });

  drawingManager.on('textEdit', ({ drawing }) => {
    const nextText = window.prompt('Enter text:', drawing.text || 'Note');
    if (nextText !== null) {
      drawingManager.update({ ...drawing, text: nextText.trim() || 'Note' });
    }
  });

  drawingManager.on('change', () => {
    saveDrawingsToStorage();
    renderObjectsPanel();
    updateDrawingActionBar();
  });

  drawingManager.on('selection', () => {
    updateDrawingActionBar();
  });

  state.priceLines = [];
  state.brokerPriceLines = [];
  renderObjectsPanel();
  updateDrawingActionBar();
  syncChartTradeOverlays();
}

function updateDrawingActionBar() {
  if (!drawingManager) {
    drawingActionBar.classList.add('hidden');
    return;
  }
  const selectedIds = drawingManager.selection();
  if (!selectedIds || selectedIds.length === 0) {
    drawingActionBar.classList.add('hidden');
    return;
  }
  const first = drawingManager.get(selectedIds[0]);
  if (first) {
    const color = first.style?.color || '#2962ff';
    const width = first.style?.lineWidth || 1;
    const style = first.style?.lineStyle ?? 0;
    dabColorInput.value = color;
    dabColorBar.style.background = color;
    dabWidthLabel.textContent = `— ${width}px`;
    dabStyleLabel.textContent = style === 2 ? '---' : style === 1 ? '···' : '───';
    dabLockBtn.classList.toggle('active', Boolean(first.locked));
  }
  drawingActionBar.classList.remove('hidden');
}

function updateSelectedDrawings(mutator) {
  if (!drawingManager) return;
  for (const id of drawingManager.selection()) {
    const item = drawingManager.get(id);
    if (!item) continue;
    drawingManager.update(mutator(item));
  }
  updateDrawingActionBar();
}

dabColorInput.addEventListener('input', (e) => {
  const color = e.target.value;
  updateSelectedDrawings((item) => ({
    ...item,
    style: { ...(item.style || {}), color },
  }));
});

dabWidthBtn.addEventListener('click', () => {
  const widths = [1, 2, 3, 4];
  updateSelectedDrawings((item) => {
    const cur = item.style?.lineWidth || 1;
    const next = widths[(widths.indexOf(cur) + 1) % widths.length];
    return { ...item, style: { ...(item.style || {}), lineWidth: next } };
  });
});

dabStyleBtn.addEventListener('click', () => {
  const styles = [0, 2, 1];
  updateSelectedDrawings((item) => {
    const cur = item.style?.lineStyle ?? 0;
    const next = styles[(styles.indexOf(cur) + 1) % styles.length];
    return { ...item, style: { ...(item.style || {}), lineStyle: next } };
  });
});

dabAlertBtn.addEventListener('click', () => {
  if (!drawingManager) return;
  const ids = drawingManager.selection();
  const first = ids.length ? drawingManager.get(ids[0]) : null;
  const price = first?.points?.[0]?.price;
  if (Number.isFinite(price)) {
    addChartPriceLine({
      price,
      color: '#f59e0b',
      lineStyle: LineStyle.Dashed,
      title: `Alert ${price.toFixed(2)}`,
    });
  }
});

dabLockBtn.addEventListener('click', () => {
  updateSelectedDrawings((item) => ({
    ...item,
    locked: !item.locked,
  }));
});

function syncSeriesData() {
  if (!mainSeries) return;

  if (state.chartType === 'candlestick' || state.chartType === 'bar') {
    mainSeries.setData(
      state.bars.map(({ time, open, high, low, close }) => ({
        time,
        open,
        high,
        low,
        close,
      })),
    );
  } else {
    mainSeries.setData(
      state.bars.map(({ time, close }) => ({
        time,
        value: close,
      })),
    );
  }

  volumeSeries.setData(
    state.bars.map((bar) => ({
      time: bar.time,
      value: bar.volume,
      color: bar.close >= bar.open ? 'rgba(8, 153, 129, 0.38)' : 'rgba(242, 54, 69, 0.38)',
    })),
  );
  volumeSeries.applyOptions({ visible: state.showVolume });

  smaSeries.setData(calculateSMA(state.bars, 20));
  smaSeries.applyOptions({ visible: state.showSma });

  emaSeries.setData(calculateEMA(state.bars, 50));
  emaSeries.applyOptions({ visible: state.showEma });

  const bb = calculateBollingerBands(state.bars, 20, 2);
  bbUpperSeries.setData(bb.upper);
  bbBasisSeries.setData(bb.basis);
  bbLowerSeries.setData(bb.lower);
  bbUpperSeries.applyOptions({ visible: state.showBb });
  bbBasisSeries.applyOptions({ visible: state.showBb });
  bbLowerSeries.applyOptions({ visible: state.showBb });

  vwapSeries.setData(calculateVWAP(state.bars));
  vwapSeries.applyOptions({ visible: state.showVwap });

  if (state.bars.length > 0) {
    updateHeaderTicker();
    updateLegend(state.bars[state.bars.length - 1]);
  } else {
    resetLegendAndTicker();
  }
  countdownPrimitive.bars = state.bars;
  countdownPrimitive.refresh();
}

function resetChartSeries() {
  state.bars = [];
  createMainSeries();
  syncSeriesData();
  chart.priceScale('right').applyOptions({ autoScale: true });
}

function pushLiveBarToChart(bar) {
  if (!mainSeries) return;
  if (state.chartType === 'candlestick' || state.chartType === 'bar') {
    mainSeries.update({
      time: bar.time,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
    });
  } else {
    mainSeries.update({ time: bar.time, value: bar.close });
  }

  volumeSeries.update({
    time: bar.time,
    value: bar.volume,
    color: bar.close >= bar.open ? 'rgba(8, 153, 129, 0.38)' : 'rgba(242, 54, 69, 0.38)',
  });

  if (state.showSma) {
    const sma = calculateSMA(state.bars, 20);
    if (sma.length > 0) smaSeries.update(sma[sma.length - 1]);
  }
  if (state.showEma) {
    const ema = calculateEMA(state.bars, 50);
    if (ema.length > 0) emaSeries.update(ema[ema.length - 1]);
  }
  if (state.showBb) {
    const bb = calculateBollingerBands(state.bars, 20, 2);
    if (bb.upper.length > 0) {
      bbUpperSeries.update(bb.upper[bb.upper.length - 1]);
      bbBasisSeries.update(bb.basis[bb.basis.length - 1]);
      bbLowerSeries.update(bb.lower[bb.lower.length - 1]);
    }
  }
  if (state.showVwap) {
    const vwap = calculateVWAP(state.bars);
    if (vwap.length > 0) vwapSeries.update(vwap[vwap.length - 1]);
  }

  updateHeaderTicker();
  updateLegend(bar);
  countdownPrimitive.bars = state.bars;
  countdownPrimitive.refresh();
  updateChartPositionPnls(bar.close);
}

function setFyersStatus(status, message) {
  fyersDot.classList.remove('connected', 'connecting', 'error');
  fyersStatusMsg.classList.remove('connected', 'error', 'neutral');

  if (status === 'connected') {
    fyersDot.classList.add('connected');
    fyersStatusMsg.classList.add('connected');
    fyersBtnLabel.textContent = 'FYERS Live';
  } else if (status === 'connecting') {
    fyersDot.classList.add('connecting');
    fyersStatusMsg.classList.add('neutral');
    fyersBtnLabel.textContent = 'Connecting...';
  } else if (status === 'error') {
    fyersDot.classList.add('error');
    fyersStatusMsg.classList.add('error');
    fyersBtnLabel.textContent = 'FYERS Error';
  } else {
    fyersStatusMsg.classList.add('neutral');
    fyersBtnLabel.textContent = 'FYERS';
  }

  fyersStatusMsg.textContent = message;
}

function stopFyersConnection() {
  if (state.stopFeed) {
    state.stopFeed();
    state.stopFeed = null;
  }
}

function startFyersConnection({ auth = '', symbol }) {
  stopFyersConnection();
  state.symbol = symbol;
  state.auth = auth;
  resetChartSeries();

  state.stopFeed = startFyersFeed({
    auth,
    symbol,
    timeframe: state.timeframe,
    onHistory: (bars) => {
      state.bars = bars;
      syncSeriesData();
      syncChartTradeOverlays();
      chart.timeScale().fitContent();
    },
    onTick: (tick) => {
      if (!state.isLive) return;
      const { bar } = applyTickToBars(state.bars, tick, state.timeframe);
      pushLiveBarToChart(bar);
      if (state.bars.length === 1) {
        chart.timeScale().fitContent();
      }
    },
    onStatus: setFyersStatus,
    onError: (msg) => setFyersStatus('error', msg),
  });
}

for (const preset of FYERS_PRESETS) {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'preset-chip';
  chip.textContent = preset.label;
  chip.addEventListener('click', () => {
    fyersSymbolEl.value = preset.symbol;
  });
  fyersPresetsEl.appendChild(chip);
}

fyersBtn.addEventListener('click', () => {
  fyersModal.classList.remove('hidden');
});

quickSymbolBtn.addEventListener('click', () => {
  fyersModal.classList.remove('hidden');
});

fyersClose.addEventListener('click', () => {
  fyersModal.classList.add('hidden');
});

fyersModal.addEventListener('click', (e) => {
  if (e.target === fyersModal) {
    fyersModal.classList.add('hidden');
  }
});

fyersDisconnectBtn.addEventListener('click', () => {
  stopFyersConnection();
  setFyersStatus('disconnected', 'Disconnected');
  fyersModal.classList.add('hidden');
});

fyersForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const auth = buildFyersAuth(fyersAppIdEl.value, fyersTokenEl.value);
  const symbol = fyersSymbolEl.value.trim();

  if (!auth && !state.envConfigured) {
    setFyersStatus('error', 'Enter your FYERS token (or set FYERS_TOKEN in .env).');
    return;
  }
  if (!symbol) {
    setFyersStatus('error', 'Please enter a FYERS symbol (e.g. NSE:NIFTY50-INDEX).');
    return;
  }

  startFyersConnection({
    auth,
    symbol,
  });

  fyersModal.classList.add('hidden');
});

function applyTheme(themeName) {
  state.theme = themeName;
  localStorage.setItem('tv_theme', themeName);
  document.documentElement.setAttribute('data-theme', themeName);
  const palette = THEMES[themeName];
  chart.applyOptions({
    layout: {
      background: { type: ColorType.Solid, color: palette.background },
      textColor: palette.textColor,
    },
    grid: {
      vertLines: { color: palette.gridColor },
      horzLines: { color: palette.gridColor },
    },
    rightPriceScale: { borderColor: palette.borderColor },
    timeScale: { borderColor: palette.borderColor },
  });
  themeBtn.textContent = themeName === 'dark' ? 'Light' : 'Dark';
}

const chartStage = document.querySelector('.chart-stage');
let hoveredPrice = null;
let isHoveringPlusBtn = false;
let menuOpenPrice = null;

function isPointInPlusBtn(clientX, clientY) {
  if (hoverPlusBtn.classList.contains('hidden')) return false;
  const rect = hoverPlusBtn.getBoundingClientRect();
  return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
}

function closePlusMenu() {
  plusMenuEl.classList.add('hidden');
  menuOpenPrice = null;
}

function addChartPriceLine({ price, color, lineStyle = LineStyle.Dashed, title = '' }) {
  if (!mainSeries || !Number.isFinite(price)) return;
  const rounded = Number(price.toFixed(2));
  const line = mainSeries.createPriceLine({
    price: rounded,
    color,
    lineWidth: 1,
    lineStyle,
    axisLabelVisible: true,
    title,
  });
  state.priceLines.push({
    id: `${Date.now()}-${Math.random()}`,
    price: rounded,
    label: title || `H-Line ${rounded}`,
    color,
    line,
  });
  renderObjectsPanel();
}

function renderWatchlistPanel() {
  panelWatchlistEl.innerHTML = '';
  for (const preset of FYERS_PRESETS) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `watchlist-item${state.symbol === preset.symbol ? ' active' : ''}`;
    row.innerHTML = `<span>${preset.label}</span><span class="watchlist-sub">${preset.symbol}</span>`;
    row.addEventListener('click', () => {
      switchChartSymbol(preset.symbol);
    });
    panelWatchlistEl.appendChild(row);
  }
}

function renderObjectsPanel() {
  panelObjectsEl.innerHTML = '';
  const allDrawings = drawingManager ? drawingManager.drawings() : [];
  if (state.priceLines.length === 0 && allDrawings.length === 0) {
    panelObjectsEl.innerHTML = '<div class="panel-empty">No alerts, orders, or drawings yet.</div>';
    return;
  }
  for (const item of state.priceLines) {
    const row = document.createElement('div');
    row.className = 'object-item';
    row.innerHTML = `<span>${item.label} · ${item.price.toFixed(2)}</span><button type="button" class="object-remove" title="Remove">✕</button>`;
    row.querySelector('.object-remove').addEventListener('click', () => {
      mainSeries?.removePriceLine(item.line);
      state.priceLines = state.priceLines.filter((p) => p.id !== item.id);
      renderObjectsPanel();
    });
    panelObjectsEl.appendChild(row);
  }
  for (const d of allDrawings) {
    const row = document.createElement('div');
    row.className = 'object-item';
    const firstPrice = d.points?.[0]?.price;
    const priceLabel = Number.isFinite(firstPrice) ? ` · ${firstPrice.toFixed(2)}` : '';
    row.innerHTML = `<span>${d.kind}${priceLabel}</span><button type="button" class="object-remove" title="Remove">✕</button>`;
    row.querySelector('.object-remove').addEventListener('click', () => {
      drawingManager?.remove(d.id);
    });
    panelObjectsEl.appendChild(row);
  }
}

const LINE_TOOL_GROUPS = [
  {
    title: 'LINES',
    items: [
      { kind: 'trend-line', label: 'Trendline', shortcut: '⌥ T' },
      { kind: 'ray', label: 'Ray', shortcut: '' },
      { kind: 'info-line', label: 'Info line', shortcut: '' },
      { kind: 'extended-line', label: 'Extended line', shortcut: '' },
      { kind: 'trend-angle', label: 'Trend angle', shortcut: '' },
      { kind: 'horizontal-line', label: 'Horizontal line', shortcut: '⌥ H' },
      { kind: 'horizontal-ray', label: 'Horizontal ray', shortcut: '⌥ J' },
      { kind: 'vertical-line', label: 'Vertical line', shortcut: '⌥ V' },
      { kind: 'cross-line', label: 'Crossline', shortcut: '⌥ C' },
    ],
  },
  {
    title: 'CHANNELS',
    items: [
      { kind: 'parallel-channel', label: 'Parallel channel', shortcut: '' },
      { kind: 'regression-trend', label: 'Regression trend', shortcut: '' },
      { kind: 'flat-top-bottom', label: 'Flat top/bottom', shortcut: '' },
      { kind: 'disjoint-channel', label: 'Disjoint channel', shortcut: '' },
    ],
  },
  {
    title: 'PITCHFORKS',
    items: [
      { kind: 'pitchfork', label: 'Pitchfork', shortcut: '' },
      { kind: 'schiff-pitchfork', label: 'Schiff pitchfork', shortcut: '' },
      { kind: 'modified-schiff-pitchfork', label: 'Modified Schiff pitchfork', shortcut: '' },
      { kind: 'inside-pitchfork', label: 'Inside pitchfork', shortcut: '' },
    ],
  },
];

function renderLinesPopover() {
  linesPopover.innerHTML = '';
  LINE_TOOL_GROUPS.forEach((group, idx) => {
    if (idx > 0) {
      const div = document.createElement('div');
      div.className = 'lines-divider';
      linesPopover.appendChild(div);
    }
    const header = document.createElement('div');
    header.className = 'lines-group-title';
    header.textContent = group.title;
    linesPopover.appendChild(header);

    for (const item of group.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `lines-item${state.activeTool === item.kind ? ' active' : ''}`;
      btn.innerHTML = `<span>${item.label}</span>${item.shortcut ? `<span class="lines-item-shortcut">${item.shortcut}</span>` : ''}`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        linesToolBtn.dataset.tool = item.kind;
        setActiveTool(item.kind);
        linesPopover.classList.add('hidden');
      });
      linesPopover.appendChild(btn);
    }
  });
}

linesToolBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const rect = linesToolBtn.getBoundingClientRect();
  linesPopover.style.top = `${Math.round(rect.top)}px`;
  renderLinesPopover();
  linesPopover.classList.toggle('hidden');
});

function setActiveTool(tool) {
  state.activeTool = tool;
  state.pendingPoint = null;
  if (drawingManager) {
    drawingManager.setTool(tool === 'crosshair' ? null : tool);
  }
  document.querySelectorAll('#drawing-toolbar [data-tool]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  });
}

function updateSymbolPillLabel(sym) {
  const short = sym.includes(':') ? sym.split(':')[1] : sym;
  symbolPillLabel.textContent = short;
}

async function syncLotSizeForSymbol(symbol, hintLotSize = null) {
  let lot = Number(hintLotSize);
  if (!Number.isFinite(lot) || lot < 1) {
    lot = 1;
    try {
      const res = await fetch(`/fyers-symbol-info?symbol=${encodeURIComponent(symbol)}`);
      if (res.ok) {
        const info = await res.json();
        if (Number(info?.lotSize) >= 1) lot = Number(info.lotSize);
      }
    } catch {
      // keep default lot 1
    }
  }
  state.lotSize = lot;
  orderQtyEl.min = String(lot);
  orderQtyEl.step = String(lot);
  orderQtyEl.value = String(lot);
  orderQtyEl.title = `Quantity (Lot size: ${lot})`;
}

function switchChartSymbol(nextSymbol, hintLotSize = null) {
  state.symbol = nextSymbol;
  fyersSymbolEl.value = nextSymbol;
  updateSymbolPillLabel(nextSymbol);
  renderWatchlistPanel();
  void syncLotSizeForSymbol(nextSymbol, hintLotSize);
  if (state.auth || state.envConfigured) {
    startFyersConnection({
      auth: state.auth,
      symbol: nextSymbol,
    });
  } else {
    resetChartSeries();
  }
}

function getKotakTradingSymbol() {
  if (kotakState.activeTradingSymbol) return kotakState.activeTradingSymbol;
  return state.symbol.includes(':') ? state.symbol.split(':')[1] : state.symbol;
}

async function submitChartOrder({
  transactionType,
  orderType,
  price = 0,
  triggerPrice = 0,
  color = '#2962ff',
  title = 'Order',
}) {
  const lot = Math.max(1, state.lotSize || 1);
  let qty = Math.max(lot, Number(orderQtyEl.value) || lot);
  if (qty % lot !== 0) {
    qty = Math.ceil(qty / lot) * lot;
    orderQtyEl.value = String(qty);
  }
  const tradingSymbol = getKotakTradingSymbol();
  const displayPrice =
    price > 0 ? price : state.bars.length > 0 ? state.bars[state.bars.length - 1].close : 0;

  if (displayPrice > 0) {
    addChartPriceLine({
      price: displayPrice,
      color,
      lineStyle: LineStyle.Dashed,
      title: `${title} (${qty})`,
    });
  }

  appendKotakActivity(
    `Placing ${transactionType === 'B' ? 'BUY' : 'SELL'} ${qty} ${tradingSymbol} (${orderType}${price > 0 ? ` @ ${price.toFixed(2)}` : ''})...`,
  );

  try {
    const res = await placeBrintoKotakOrder({
      tradingSymbol,
      transactionType,
      quantity: String(qty),
      product: 'NRML',
      orderType,
      price: orderType === 'MKT' ? '0' : String(Number(price).toFixed(2)),
      triggerPrice: triggerPrice > 0 ? String(Number(triggerPrice).toFixed(2)) : '0',
      validity: 'DAY',
      amo: 'NO',
    });
    appendKotakActivity(`Order placed: ${JSON.stringify(res).slice(0, 120)}`);
    void refreshKotakData();
  } catch (err) {
    appendKotakActivity(`Order failed: ${err.message}`);
  }
}

function openPlusMenu(price, btnRect) {
  if (!Number.isFinite(price)) return;
  menuOpenPrice = price;
  const priceStr = price.toFixed(2);
  const sym = state.symbol;
  const lastClose = state.bars.length > 0 ? state.bars[state.bars.length - 1].close : price;
  const isAbove = price >= lastClose;

  const items = [
    {
      icon: `<svg class="plus-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3"/></svg>`,
      label: `Add alert on ${sym} at ${priceStr}`,
      shortcut: '⌥ A',
      action: () =>
        addChartPriceLine({
          price,
          color: '#f59e0b',
          lineStyle: LineStyle.Dashed,
          title: `Alert ${priceStr}`,
        }),
    },
    { divider: true },
    isAbove
      ? {
          icon: `<svg class="plus-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m7 10 5 5 5-5"/></svg>`,
          label: `Sell 1 ${sym} @ ${priceStr} limit`,
          shortcut: '⌥ ⇧ S',
          action: () =>
            void submitChartOrder({
              transactionType: 'S',
              orderType: 'L',
              price,
              color: '#f23645',
              title: 'Sell Limit',
            }),
        }
      : {
          icon: `<svg class="plus-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m7 14 5-5 5 5"/></svg>`,
          label: `Buy 1 ${sym} @ ${priceStr} limit`,
          shortcut: '⌥ ⇧ B',
          action: () =>
            void submitChartOrder({
              transactionType: 'B',
              orderType: 'L',
              price,
              color: '#089981',
              title: 'Buy Limit',
            }),
        },
    isAbove
      ? {
          icon: `<svg class="plus-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m7 14 5-5 5 5"/></svg>`,
          label: `Buy 1 ${sym} @ ${priceStr} stop`,
          shortcut: '',
          action: () =>
            void submitChartOrder({
              transactionType: 'B',
              orderType: 'SL-M',
              price: 0,
              triggerPrice: price,
              color: '#089981',
              title: 'Buy Stop',
            }),
        }
      : {
          icon: `<svg class="plus-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m7 10 5 5 5-5"/></svg>`,
          label: `Sell 1 ${sym} @ ${priceStr} stop`,
          shortcut: '',
          action: () =>
            void submitChartOrder({
              transactionType: 'S',
              orderType: 'SL-M',
              price: 0,
              triggerPrice: price,
              color: '#f23645',
              title: 'Sell Stop',
            }),
        },
    {
      icon: `<svg class="plus-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M7 13l3-3 3 2 4-4"/></svg>`,
      label: `Add order on ${sym} at ${priceStr}...`,
      shortcut: '⇧ T',
      action: () =>
        void submitChartOrder({
          transactionType: isAbove ? 'S' : 'B',
          orderType: 'L',
          price,
          color: '#2962ff',
          title: `Limit ${priceStr}`,
        }),
    },
    { divider: true },
    {
      icon: `<svg class="plus-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 12h6m6 0h6"/><circle cx="12" cy="12" r="2.5"/></svg>`,
      label: `Draw horizontal line at ${priceStr}`,
      shortcut: '⌥ H',
      action: () => {
        const lastTime =
          state.bars.length > 0 ? state.bars[state.bars.length - 1].time : Math.floor(Date.now() / 1000);
        if (drawingManager) {
          const created = drawingManager.add({
            kind: 'horizontal-line',
            points: [{ time: lastTime, price: Number(price.toFixed(2)) }],
            style: { color: '#2962ff', lineWidth: 1, lineStyle: 0 },
          });
          if (created?.id) {
            drawingManager.select([created.id]);
            updateDrawingActionBar();
          }
        } else {
          addChartPriceLine({
            price,
            color: '#2962ff',
            lineStyle: LineStyle.Solid,
            title: '',
          });
        }
      },
    },
  ];

  plusMenuEl.innerHTML = '';
  for (const item of items) {
    if (item.divider) {
      const div = document.createElement('div');
      div.className = 'plus-menu-divider';
      plusMenuEl.appendChild(div);
      continue;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'plus-menu-item';
    btn.setAttribute('role', 'menuitem');
    btn.innerHTML = `
      <span class="plus-menu-left">${item.icon}<span class="plus-menu-label">${item.label}</span></span>
      ${item.shortcut ? `<span class="plus-menu-shortcut">${item.shortcut}</span>` : ''}
    `;
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      item.action();
      closePlusMenu();
    });
    plusMenuEl.appendChild(btn);
  }

  plusMenuEl.classList.remove('hidden');

  const stageRect = chartStage.getBoundingClientRect();
  const menuRect = plusMenuEl.getBoundingClientRect();
  const preferredLeft = btnRect.right - stageRect.left - menuRect.width;
  const left = Math.max(12, Math.min(preferredLeft, stageRect.width - menuRect.width - 12));
  const preferredTop = btnRect.bottom - stageRect.top + 6;
  const top =
    preferredTop + menuRect.height > stageRect.height - 12
      ? Math.max(12, btnRect.top - stageRect.top - menuRect.height - 6)
      : preferredTop;

  plusMenuEl.style.left = `${Math.round(left)}px`;
  plusMenuEl.style.top = `${Math.round(top)}px`;
}

document.addEventListener('click', (e) => {
  if (!plusMenuEl.classList.contains('hidden')) {
    if (!plusMenuEl.contains(e.target) && !isPointInPlusBtn(e.clientX, e.clientY)) {
      closePlusMenu();
    }
  }
  if (!indicatorsMenu.classList.contains('hidden')) {
    if (!indicatorsMenu.contains(e.target) && !indicatorsBtn.contains(e.target)) {
      indicatorsMenu.classList.add('hidden');
      indicatorsBtn.classList.remove('active');
    }
  }
  if (!chartTypeMenu.classList.contains('hidden')) {
    if (!chartTypeMenu.contains(e.target) && !chartTypeBtn.contains(e.target)) {
      chartTypeMenu.classList.add('hidden');
      chartTypeBtn.classList.remove('active');
    }
  }
  if (!tfPopover.classList.contains('hidden')) {
    if (!tfPopover.contains(e.target) && !tfDropdownBtn.contains(e.target)) {
      tfPopover.classList.add('hidden');
      tfDropdownBtn.classList.remove('active');
    }
  }
  if (!linesPopover.classList.contains('hidden')) {
    if (!linesPopover.contains(e.target) && !linesToolBtn.contains(e.target)) {
      linesPopover.classList.add('hidden');
    }
  }
});

const TF_GROUPS = [
  { title: 'SECONDS', items: ['5s', '10s', '15s', '30s', '45s'] },
  { title: 'MINUTES', items: ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m'] },
  { title: 'HOURS', items: ['1H', '2H', '3H', '4H'] },
  { title: 'DAYS', items: ['1D', '1W', '1M'] },
];
const TF_FAVORITES = new Set(['1m', '3m', '5m', '15m', '1H', '1D']);

function selectTimeframe(tf) {
  state.timeframe = tf;
  updateBarCountdown();
  document.querySelectorAll('#timeframe-group .seg-btn').forEach((el) => {
    el.classList.toggle('active', el.dataset.tf === tf);
  });
  renderTfPopover(tfSearchInput.value);
  if (state.auth || state.envConfigured) {
    startFyersConnection({
      auth: state.auth,
      symbol: state.symbol,
    });
  } else {
    resetChartSeries();
  }
}

function renderTfPopover(filter = '') {
  const q = filter.trim().toLowerCase();
  tfSectionsEl.innerHTML = '';
  for (const group of TF_GROUPS) {
    const matched = group.items.filter((item) => !q || item.toLowerCase().includes(q));
    if (matched.length === 0) continue;
    const sec = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'tf-section-title';
    title.textContent = group.title;
    const grid = document.createElement('div');
    grid.className = 'tf-grid';

    for (const tf of matched) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tf-chip${state.timeframe === tf ? ' active' : ''}`;
      btn.textContent = tf.replace('H', 'h');
      if (TF_FAVORITES.has(tf)) {
        const star = document.createElement('span');
        star.className = 'tf-chip-star';
        star.textContent = '★';
        btn.appendChild(star);
      }
      btn.addEventListener('click', () => {
        tfPopover.classList.add('hidden');
        tfDropdownBtn.classList.remove('active');
        selectTimeframe(tf);
      });
      grid.appendChild(btn);
    }

    sec.appendChild(title);
    sec.appendChild(grid);
    tfSectionsEl.appendChild(sec);
  }
}

tfDropdownBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  chartTypeMenu.classList.add('hidden');
  indicatorsMenu.classList.add('hidden');
  const isHidden = tfPopover.classList.toggle('hidden');
  tfDropdownBtn.classList.toggle('active', !isHidden);
  if (!isHidden) {
    renderTfPopover(tfSearchInput.value);
    tfSearchInput.focus();
  }
});

tfSearchInput.addEventListener('input', () => {
  renderTfPopover(tfSearchInput.value);
});

tfSearchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const first = tfSectionsEl.querySelector('.tf-chip');
    first?.click();
  }
});

chartTypeBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  indicatorsMenu.classList.add('hidden');
  indicatorsBtn.classList.remove('active');
  const isHidden = chartTypeMenu.classList.toggle('hidden');
  chartTypeBtn.classList.toggle('active', !isHidden);
});

indicatorsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  chartTypeMenu.classList.add('hidden');
  chartTypeBtn.classList.remove('active');
  const isHidden = indicatorsMenu.classList.toggle('hidden');
  indicatorsBtn.classList.toggle('active', !isHidden);
});

const redoStack = [];

undoBtn.addEventListener('click', () => {
  const list = drawingManager ? drawingManager.drawings() : [];
  if (list.length > 0) {
    const last = list[list.length - 1];
    redoStack.push({ kind: 'drawing', item: last });
    drawingManager.remove(last.id);
    return;
  }
  if (state.priceLines.length > 0) {
    const lastLine = state.priceLines.pop();
    mainSeries?.removePriceLine(lastLine.line);
    redoStack.push({ kind: 'priceLine', item: lastLine });
    renderObjectsPanel();
  }
});

redoBtn.addEventListener('click', () => {
  if (redoStack.length === 0) return;
  const entry = redoStack.pop();
  if (entry.kind === 'drawing') {
    drawingManager?.add(entry.item);
  } else if (entry.kind === 'priceLine') {
    addChartPriceLine({
      price: entry.item.price,
      color: entry.item.color,
      lineStyle: LineStyle.Dashed,
      title: entry.item.label.startsWith('H-Line') ? '' : entry.item.label,
    });
  }
});

quickAlertBtn.addEventListener('click', () => {
  if (state.bars.length === 0) return;
  const lastClose = state.bars[state.bars.length - 1].close;
  addChartPriceLine({
    price: lastClose,
    color: '#f59e0b',
    lineStyle: LineStyle.Dashed,
    title: `Alert ${lastClose.toFixed(2)}`,
  });
});

quickSellBtn.addEventListener('click', () => {
  void submitChartOrder({
    transactionType: 'S',
    orderType: 'MKT',
    price: 0,
    color: '#f23645',
    title: 'SELL MKT',
  });
});

quickBuyBtn.addEventListener('click', () => {
  void submitChartOrder({
    transactionType: 'B',
    orderType: 'MKT',
    price: 0,
    color: '#2962ff',
    title: 'BUY MKT',
  });
});

document.getElementById('range-group').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-days]');
  if (!btn || state.bars.length === 0) return;
  document.querySelectorAll('#range-group .range-btn').forEach((el) => {
    el.classList.toggle('active', el === btn);
  });
  const days = btn.dataset.days;
  if (days === 'all') {
    chart.timeScale().fitContent();
    return;
  }
  const to = state.bars[state.bars.length - 1].time;
  const from = to - Number(days) * 86400;
  chart.timeScale().setVisibleRange({ from, to });
});

function updateUtcClock() {
  const now = new Date();
  utcClockEl.textContent = `${now.toTimeString().slice(0, 8)} IST`;
}
updateUtcClock();
setInterval(updateUtcClock, 1000);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!linesPopover.classList.contains('hidden')) {
      linesPopover.classList.add('hidden');
      return;
    }
    if (!symbolSearchModal.classList.contains('hidden')) {
      symbolSearchModal.classList.add('hidden');
      return;
    }
    if (!plusMenuEl.classList.contains('hidden')) {
      closePlusMenu();
      return;
    }
    setActiveTool('crosshair');
    return;
  }
  if (e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 't') {
      e.preventDefault();
      setActiveTool('trend-line');
    } else if (k === 'h') {
      e.preventDefault();
      setActiveTool('horizontal-line');
    } else if (k === 'j') {
      e.preventDefault();
      setActiveTool('horizontal-ray');
    } else if (k === 'v') {
      e.preventDefault();
      setActiveTool('vertical-line');
    } else if (k === 'c') {
      e.preventDefault();
      setActiveTool('cross-line');
    } else if (k === 'a' && hoveredPrice !== null) {
      e.preventDefault();
      addChartPriceLine({
        price: hoveredPrice,
        color: '#f59e0b',
        lineStyle: LineStyle.Dashed,
        title: `Alert ${hoveredPrice.toFixed(2)}`,
      });
    }
  }
});

chartStage.addEventListener('mousemove', (e) => {
  const overBtn = isPointInPlusBtn(e.clientX, e.clientY);
  if (overBtn !== isHoveringPlusBtn) {
    isHoveringPlusBtn = overBtn;
    hoverPlusBtn.classList.toggle('is-hovered', overBtn);
    chartStage.classList.toggle('plus-cursor', overBtn);
  }

  const rect = chartContainer.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const hitClose = tradeOverlaysPrimitive.hitTestClose(x, y);
  let hoverChanged = false;
  for (const item of tradeOverlaysPrimitive.items) {
    const nextHover = item === hitClose;
    if (item.hoveredClose !== nextHover) {
      item.hoveredClose = nextHover;
      hoverChanged = true;
    }
  }
  if (hoverChanged) tradeOverlaysPrimitive.refresh();
  chartStage.classList.toggle('plus-cursor', overBtn || Boolean(hitClose));
});

chartStage.addEventListener('mouseleave', () => {
  isHoveringPlusBtn = false;
  hoveredPrice = null;
  hoverPlusBtn.classList.remove('hidden', 'is-hovered');
  hoverPlusBtn.classList.add('hidden');
  chartStage.classList.remove('plus-cursor');
});

chartStage.addEventListener('click', (e) => {
  const rect = chartContainer.getBoundingClientRect();
  const closeHit = tradeOverlaysPrimitive.hitTestClose(e.clientX - rect.left, e.clientY - rect.top);
  if (closeHit?.onClose) {
    void closeHit.onClose();
    return;
  }
  if (!isPointInPlusBtn(e.clientX, e.clientY)) return;
  if (!mainSeries || hoveredPrice === null || !Number.isFinite(hoveredPrice)) return;
  if (!plusMenuEl.classList.contains('hidden') && menuOpenPrice !== null) {
    closePlusMenu();
    return;
  }
  openPlusMenu(hoveredPrice, hoverPlusBtn.getBoundingClientRect());
});

chart.subscribeCrosshairMove((param) => {
  if (
    param.point &&
    mainSeries &&
    param.point.y >= 0 &&
    param.point.y <= chartContainer.clientHeight - 28
  ) {
    const price = mainSeries.coordinateToPrice(param.point.y);
    if (price !== null && Number.isFinite(price)) {
      hoveredPrice = price;
      const scaleWidth = chart.priceScale('right').width();
      hoverPlusBtn.style.right = `${Math.max(48, Math.round(scaleWidth + 6))}px`;
      hoverPlusBtn.style.transform = `translate3d(0, calc(${Math.round(param.point.y)}px - 50%), 0)`;
      hoverPlusBtn.classList.remove('hidden');
    }
  } else {
    hoveredPrice = null;
    isHoveringPlusBtn = false;
    hoverPlusBtn.classList.add('hidden');
    hoverPlusBtn.classList.remove('is-hovered');
    chartStage.classList.remove('plus-cursor');
  }

  if (!param.time || !param.seriesData || !mainSeries) {
    updateLegend(state.bars[state.bars.length - 1]);
    return;
  }
  const matched = state.bars.find((b) => b.time === param.time);
  if (matched) {
    updateLegend(matched);
  }
});

let searchCategory = 'All';
let searchDebounceTimer = null;
let activeOptionUnderlying = null;

function showSearchListView() {
  optionsChainView.classList.add('hidden');
  searchListView.classList.remove('hidden');
}

async function loadOptionsChain(item, timestamp = '') {
  activeOptionUnderlying = item;
  searchListView.classList.add('hidden');
  optionsChainView.classList.remove('hidden');
  ocTitleEl.textContent = `${item.shortName} Options`;
  ocRowsEl.innerHTML = '<div class="panel-empty">Loading option chain...</div>';

  try {
    const chain = await fetchFyersOptionChain({
      auth: state.auth,
      symbol: item.symbol,
      strikecount: 12,
      timestamp,
    });

    ocExpiriesEl.innerHTML = '';
    const activeExp = timestamp || chain.expiryData[0]?.expiry || '';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const byMonth = new Map();
    for (const exp of chain.expiryData.slice(0, 10)) {
      const [dd, mm] = String(exp.date || '').split('-');
      const monthLabel = months[Number(mm) - 1] || 'Exp';
      const dayLabel = dd ? String(Number(dd)) : exp.date;
      if (!byMonth.has(monthLabel)) byMonth.set(monthLabel, []);
      byMonth.get(monthLabel).push({ ...exp, dayLabel });
    }

    for (const [monthLabel, exps] of byMonth.entries()) {
      const group = document.createElement('div');
      group.className = 'oc-exp-group';
      const mEl = document.createElement('span');
      mEl.className = 'oc-exp-month';
      mEl.textContent = monthLabel;
      const daysEl = document.createElement('div');
      daysEl.className = 'oc-exp-days';

      for (const exp of exps) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `oc-exp-btn${String(exp.expiry) === String(activeExp) ? ' active' : ''}`;
        btn.textContent = exp.dayLabel;
        btn.title = exp.date;
        btn.addEventListener('click', () => {
          void loadOptionsChain(item, exp.expiry);
        });
        daysEl.appendChild(btn);
      }
      group.appendChild(mEl);
      group.appendChild(daysEl);
      ocExpiriesEl.appendChild(group);
    }

    if (chain.strikes.length === 0) {
      ocRowsEl.innerHTML = '<div class="panel-empty">No option strikes returned for this symbol.</div>';
      return;
    }

    const maxOi = Math.max(
      1,
      ...chain.strikes.flatMap((s) => [s.ce?.oi || 0, s.pe?.oi || 0]),
    );

    ocRowsEl.innerHTML = '';
    let spotInserted = false;

    for (const row of chain.strikes) {
      if (!spotInserted && chain.spotPrice !== null && row.strike >= chain.spotPrice) {
        spotInserted = true;
        const divider = document.createElement('div');
        divider.className = 'oc-spot-divider';
        divider.innerHTML = `<span class="oc-spot-pill">${item.shortName} ${chain.spotPrice.toLocaleString()}</span>`;
        ocRowsEl.appendChild(divider);
      }

      const ceItm = chain.spotPrice !== null && row.strike < chain.spotPrice;
      const peItm = chain.spotPrice !== null && row.strike > chain.spotPrice;
      const ceOiPct = Math.round(((row.ce?.oi || 0) / maxOi) * 100);
      const peOiPct = Math.round(((row.pe?.oi || 0) / maxOi) * 100);

      const rowEl = document.createElement('div');
      rowEl.className = 'oc-row';

      const ceBtn = document.createElement('button');
      ceBtn.type = 'button';
      ceBtn.className = `oc-side ce${ceItm ? ' itm' : ''}`;
      ceBtn.innerHTML = row.ce
        ? `<span>${row.ce.ltp.toFixed(2)}</span>
           <span>${row.ce.volume.toLocaleString()}</span>
           <span class="oc-oi-wrap">
             <span class="oc-oi-val ce">${row.ce.oi.toLocaleString()}</span>
             <span class="oc-oi-bar-track ce"><span class="oc-oi-bar ce" style="width:${ceOiPct}%"></span></span>
           </span>`
        : '<span>--</span><span>--</span><span>--</span>';
      if (row.ce?.symbol) {
        ceBtn.addEventListener('click', () => {
          symbolSearchModal.classList.add('hidden');
          switchChartSymbol(row.ce.symbol);
        });
      }

      const strikeEl = document.createElement('div');
      strikeEl.className = 'oc-strike-cell';
      strikeEl.textContent = row.strike.toLocaleString();

      const peBtn = document.createElement('button');
      peBtn.type = 'button';
      peBtn.className = `oc-side pe${peItm ? ' itm' : ''}`;
      peBtn.innerHTML = row.pe
        ? `<span class="oc-oi-wrap">
             <span class="oc-oi-val pe">${row.pe.oi.toLocaleString()}</span>
             <span class="oc-oi-bar-track pe"><span class="oc-oi-bar pe" style="width:${peOiPct}%"></span></span>
           </span>
           <span>${row.pe.volume.toLocaleString()}</span>
           <span>${row.pe.ltp.toFixed(2)}</span>`
        : '<span>--</span><span>--</span><span>--</span>';
      if (row.pe?.symbol) {
        peBtn.addEventListener('click', () => {
          symbolSearchModal.classList.add('hidden');
          switchChartSymbol(row.pe.symbol);
        });
      }

      rowEl.appendChild(ceBtn);
      rowEl.appendChild(strikeEl);
      rowEl.appendChild(peBtn);
      ocRowsEl.appendChild(rowEl);
    }
  } catch (err) {
    ocRowsEl.innerHTML = `<div class="panel-empty">${err.message || 'Failed to load option chain'}</div>`;
  }
}

ocBackBtn.addEventListener('click', showSearchListView);
ocCloseBtn.addEventListener('click', () => {
  symbolSearchModal.classList.add('hidden');
});

async function runFyersSymbolSearch() {
  const q = symbolSearchInput.value.trim();
  symbolSearchResults.innerHTML = '<div class="panel-empty">Searching FYERS symbols...</div>';
  try {
    const params = new URLSearchParams({ q, category: searchCategory });
    const res = await fetch(`/fyers-search?${params.toString()}`);
    if (!res.ok) throw new Error('Search unavailable');
    const { items = [] } = await res.json();

    if (items.length === 0) {
      symbolSearchResults.innerHTML = '<div class="panel-empty">No matching FYERS symbols found.</div>';
      return;
    }

    symbolSearchResults.innerHTML = '';
    for (const item of items) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'search-row';
      const exchClass = item.exchange.toLowerCase();
      const avatarText = item.shortName.slice(0, 2).toUpperCase();
      row.innerHTML = `
        <span class="search-row-left">
          <span class="search-avatar ${exchClass}">${avatarText}</span>
          <span class="search-row-main">
            <span class="search-row-title">${item.shortName}</span>
            <span class="search-row-sub">
              <span class="search-desc">${item.description}</span>
              <span class="search-tag">${item.category}</span>
            </span>
          </span>
        </span>
        <span class="search-row-right">${item.exchange}</span>
      `;
      row.addEventListener('click', () => {
        if (item.category === 'Options') {
          void loadOptionsChain(item);
          return;
        }
        symbolSearchModal.classList.add('hidden');
        switchChartSymbol(item.symbol);
      });
      symbolSearchResults.appendChild(row);
    }
  } catch {
    symbolSearchResults.innerHTML = '<div class="panel-empty">Failed to load FYERS symbol list.</div>';
  }
}

symbolPillBtn.addEventListener('click', () => {
  showSearchListView();
  symbolSearchModal.classList.remove('hidden');
  symbolSearchInput.focus();
  symbolSearchInput.select();
  void runFyersSymbolSearch();
});

symbolSearchClear.addEventListener('click', () => {
  symbolSearchInput.value = '';
  symbolSearchInput.focus();
  void runFyersSymbolSearch();
});

symbolSearchClose.addEventListener('click', () => {
  symbolSearchModal.classList.add('hidden');
});

symbolSearchModal.addEventListener('click', (e) => {
  if (e.target === symbolSearchModal) {
    symbolSearchModal.classList.add('hidden');
  }
});

symbolSearchInput.addEventListener('input', () => {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    void runFyersSymbolSearch();
  }, 120);
});

searchCategories.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-cat]');
  if (!btn) return;
  searchCategory = btn.dataset.cat;
  searchCategories.querySelectorAll('.cat-pill').forEach((el) => {
    el.classList.toggle('active', el === btn);
  });
  void runFyersSymbolSearch();
});

document.getElementById('timeframe-group').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tf]');
  if (!btn) return;
  selectTimeframe(btn.dataset.tf);
});

chartTypeMenu.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-type]');
  if (!btn) return;
  state.chartType = btn.dataset.type;
  chartTypeMenu.querySelectorAll('[data-type]').forEach((el) => {
    el.classList.toggle('active', el === btn);
  });
  chartTypeMenu.classList.add('hidden');
  chartTypeBtn.classList.remove('active');
  createMainSeries();
  syncSeriesData();
});

toggleVolBtn.addEventListener('click', () => {
  state.showVolume = !state.showVolume;
  toggleVolBtn.classList.toggle('active', state.showVolume);
  volumeSeries.applyOptions({ visible: state.showVolume });
});

toggleSmaBtn.addEventListener('click', () => {
  state.showSma = !state.showSma;
  toggleSmaBtn.classList.toggle('active', state.showSma);
  smaSeries.applyOptions({ visible: state.showSma });
});

toggleEmaBtn.addEventListener('click', () => {
  state.showEma = !state.showEma;
  toggleEmaBtn.classList.toggle('active', state.showEma);
  emaSeries.applyOptions({ visible: state.showEma });
});

toggleBbBtn.addEventListener('click', () => {
  state.showBb = !state.showBb;
  toggleBbBtn.classList.toggle('active', state.showBb);
  bbUpperSeries.applyOptions({ visible: state.showBb });
  bbBasisSeries.applyOptions({ visible: state.showBb });
  bbLowerSeries.applyOptions({ visible: state.showBb });
});

toggleVwapBtn.addEventListener('click', () => {
  state.showVwap = !state.showVwap;
  toggleVwapBtn.classList.toggle('active', state.showVwap);
  vwapSeries.applyOptions({ visible: state.showVwap });
});

function setScaleMode(mode) {
  state.scaleMode = mode;
  toggleLogBtn.classList.toggle('active', mode === 'log');
  togglePctBtn.classList.toggle('active', mode === 'pct');
  const priceScaleMode =
    mode === 'log'
      ? PriceScaleMode.Logarithmic
      : mode === 'pct'
        ? PriceScaleMode.Percentage
        : PriceScaleMode.Normal;
  chart.priceScale('right').applyOptions({ mode: priceScaleMode });
}

toggleLogBtn.addEventListener('click', () => {
  setScaleMode(state.scaleMode === 'log' ? 'normal' : 'log');
});

togglePctBtn.addEventListener('click', () => {
  setScaleMode(state.scaleMode === 'pct' ? 'normal' : 'pct');
});

document.getElementById('drawing-toolbar').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tool]');
  if (!btn) return;
  setActiveTool(btn.dataset.tool);
});

zoomInBtn.addEventListener('click', () => {
  const range = chart.timeScale().getVisibleLogicalRange();
  if (!range) return;
  const span = range.to - range.from;
  const mid = (range.from + range.to) / 2;
  const nextHalf = Math.max(5, span * 0.32);
  chart.timeScale().setVisibleLogicalRange({ from: mid - nextHalf, to: mid + nextHalf });
});

magnetBtn.addEventListener('click', () => {
  state.magnetMode = !state.magnetMode;
  magnetBtn.classList.toggle('active', state.magnetMode);
  drawingManager?.setMagnet(state.magnetMode ? 'weak' : 'off');
});

keepDrawingBtn.addEventListener('click', () => {
  state.keepDrawing = !state.keepDrawing;
  keepDrawingBtn.classList.toggle('active', state.keepDrawing);
  drawingManager?.setStayInDrawingMode(state.keepDrawing);
});

lockDrawingsBtn.addEventListener('click', () => {
  state.lockDrawings = !state.lockDrawings;
  lockDrawingsBtn.classList.toggle('active', state.lockDrawings);
  drawingManager?.setInteractive(!state.lockDrawings);
});

hideDrawingsBtn.addEventListener('click', () => {
  state.hideDrawings = !state.hideDrawings;
  hideDrawingsBtn.classList.toggle('active', state.hideDrawings);
  drawingManager?.setDrawingsVisible(!state.hideDrawings);
});

dabDeleteBtn.addEventListener('click', () => {
  if (!drawingManager) return;
  const ids = [...drawingManager.selection()];
  for (const id of ids) {
    const item = drawingManager.get(id);
    if (item) redoStack.push({ kind: 'drawing', item });
    drawingManager.remove(id);
  }
  updateDrawingActionBar();
});

dabHideBtn.addEventListener('click', () => {
  if (!drawingManager) return;
  const ids = [...drawingManager.selection()];
  for (const id of ids) {
    drawingManager.setHidden(id, true);
  }
  drawingManager.select([]);
  updateDrawingActionBar();
});

clearDrawingsBtn.addEventListener('click', () => {
  for (const item of state.priceLines) {
    mainSeries?.removePriceLine(item.line);
  }
  state.priceLines = [];
  drawingManager?.clear();
  saveDrawingsToStorage();
  renderObjectsPanel();
});

screenshotBtn.addEventListener('click', () => {
  const canvas = chart.takeScreenshot();
  const link = document.createElement('a');
  link.download = `${state.symbol.replace(/[:|]/g, '_')}_${state.timeframe}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
});

fullscreenBtn.addEventListener('click', () => {
  const shell = document.querySelector('.app-shell');
  if (!document.fullscreenElement) {
    void shell?.requestFullscreen?.();
  } else {
    void document.exitFullscreen?.();
  }
});

let activePanelTab = 'watchlist';

function openPanelTab(tabName) {
  const wasHidden = rightPanel.classList.contains('hidden');
  if (!wasHidden && activePanelTab === tabName) {
    rightPanel.classList.add('hidden');
    railWatchlistBtn.classList.remove('active');
    railObjectsBtn.classList.remove('active');
    return;
  }
  activePanelTab = tabName;
  rightPanel.classList.remove('hidden');
  railWatchlistBtn.classList.toggle('active', tabName === 'watchlist');
  railObjectsBtn.classList.toggle('active', tabName === 'objects');
  document.querySelectorAll('[data-panel-tab]').forEach((t) => {
    t.classList.toggle('active', t.dataset.panelTab === tabName);
  });
  panelWatchlistEl.classList.toggle('hidden', tabName !== 'watchlist');
  panelObjectsEl.classList.toggle('hidden', tabName !== 'objects');
}

railWatchlistBtn.addEventListener('click', () => openPanelTab('watchlist'));
railObjectsBtn.addEventListener('click', () => openPanelTab('objects'));

document.querySelectorAll('[data-panel-tab]').forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.panelTab;
    activePanelTab = target;
    railWatchlistBtn.classList.toggle('active', target === 'watchlist');
    railObjectsBtn.classList.toggle('active', target === 'objects');
    document.querySelectorAll('[data-panel-tab]').forEach((t) => {
      t.classList.toggle('active', t === tab);
    });
    panelWatchlistEl.classList.toggle('hidden', target !== 'watchlist');
    panelObjectsEl.classList.toggle('hidden', target !== 'objects');
  });
});

renderWatchlistPanel();
renderObjectsPanel();

toggleLiveBtn.addEventListener('click', () => {
  state.isLive = !state.isLive;
  toggleLiveBtn.classList.toggle('live-active', state.isLive);
  liveLabelEl.textContent = state.isLive ? 'Live' : 'Paused';
});

fitBtn.addEventListener('click', () => {
  chart.priceScale('right').applyOptions({ autoScale: true });
  chart.timeScale().fitContent();
  fitBtn.classList.add('active');
});

themeBtn.addEventListener('click', () => {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
});

const resizeObserver = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const { width, height } = entry.contentRect;
    if (width > 0 && height > 0) {
      chart.applyOptions({ width, height });
    }
  }
});
resizeObserver.observe(chartContainer);

function formatCountdown(secondsLeft) {
  const hrs = Math.floor(secondsLeft / 3600);
  const mins = Math.floor((secondsLeft % 3600) / 60);
  const secs = secondsLeft % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function updateBarCountdown() {
  const step = TIMEFRAME_SECONDS[state.timeframe] || 900;
  const nowSec = Math.floor(Date.now() / 1000);
  const remaining = step - (nowSec % step);
  countdownPrimitive.countdownText = formatCountdown(remaining);
  countdownPrimitive.refresh();
}

updateBarCountdown();
setInterval(updateBarCountdown, 1000);

const kotakState = {
  token: '',
  sid: '',
  baseUrl: 'https://cis.kotaksecurities.com',
  envConfigured: false,
  stopStream: null,
  positions: [],
  orders: [],
  activity: [],
};

function setKotakOrderStatus(status, message) {
  kotakDot.classList.remove('connected', 'connecting', 'error');
  kotakModalStatus.classList.remove('connected', 'error', 'neutral');
  if (status === 'connected') {
    kotakDot.classList.add('connected');
    kotakModalStatus.classList.add('connected');
    kotakStatusLabel.textContent = 'Kotak Neo · Live';
  } else if (status === 'connecting') {
    kotakDot.classList.add('connecting');
    kotakModalStatus.classList.add('neutral');
    kotakStatusLabel.textContent = 'Kotak Neo · Connecting';
  } else if (status === 'error') {
    kotakDot.classList.add('error');
    kotakModalStatus.classList.add('error');
    kotakStatusLabel.textContent = 'Kotak Neo · Error';
  } else {
    kotakModalStatus.classList.add('neutral');
    kotakStatusLabel.textContent = 'Kotak Neo';
  }
  kotakModalStatus.textContent = message;
}

function appendKotakActivity(text) {
  const ts = new Date().toTimeString().slice(0, 8);
  kotakState.activity.unshift(`[${ts}] ${text}`);
  if (kotakState.activity.length > 50) kotakState.activity.length = 50;
  kotakActivityLog.innerHTML = kotakState.activity
    .map((line) => `<div class="activity-row">${line}</div>`)
    .join('');
}

function normalizePositionQty(pos) {
  const buyQty = Number(pos.flBuyQty ?? pos.cfBuyQty ?? 0);
  const sellQty = Number(pos.flSellQty ?? pos.cfSellQty ?? 0);
  const net = Number(pos.netQty ?? buyQty - sellQty);
  return net;
}

function kotakExchangeToFyers(exSeg = '') {
  const s = String(exSeg).toLowerCase();
  if (s.includes('mcx')) return 'MCX';
  if (s.includes('bse')) return 'BSE';
  return 'NSE';
}

async function openChartForKotakSymbol(record) {
  const trdSym = record?.trdSym || record?.sym || '';
  if (!trdSym || trdSym === '--') return;
  const exch = kotakExchangeToFyers(record?.exSeg);
  let targetSymbol = `${exch}:${trdSym}`;

  const trySearch = async (query, category = 'All') => {
    const res = await fetch(
      `/fyers-search?q=${encodeURIComponent(query)}&category=${encodeURIComponent(category)}`,
    );
    if (!res.ok) return [];
    const { items = [] } = await res.json();
    return items;
  };

  try {
    const upper = trdSym.toUpperCase();
    let items = await trySearch(trdSym);
    let match =
      items.find((i) => i.exchange === exch && i.symbol.toUpperCase().endsWith(`:${upper}`)) ||
      items.find((i) => i.exchange === exch && i.symbol.toUpperCase().includes(upper));

    if (!match) {
      const base = (record?.sym || trdSym.match(/^[A-Z]+/i)?.[0] || '').toUpperCase();
      const optMatch = upper.match(/(CE|PE)$/);
      const optType = record?.optTp === 'CE' || record?.optTp === 'PE' ? record.optTp : optMatch?.[1];
      const strikeNum = Number(record?.stkPrc);
      const strikeStr =
        Number.isFinite(strikeNum) && strikeNum > 0
          ? String(Math.round(strikeNum) === strikeNum ? Math.round(strikeNum) : strikeNum)
          : upper.match(/(\d+)(?:CE|PE)$/)?.[1] || '';

      if (base && optType && strikeStr) {
        items = await trySearch(`${base} ${strikeStr} ${optType}`, 'All');
        const expDay = record?.expDt ? String(record.expDt).match(/\b(\d{1,2})\b/)?.[1] : '';
        match =
          (expDay &&
            items.find(
              (i) => i.exchange === exch && i.description.includes(expDay),
            )) ||
          items.find((i) => i.exchange === exch) ||
          items[0];
      } else if (base && upper.endsWith('FUT')) {
        items = await trySearch(`${base} FUT`, 'Futures');
        match = items.find((i) => i.exchange === exch) || items[0];
      } else if (base) {
        items = await trySearch(base, 'All');
        match = items.find((i) => i.exchange === exch) || items[0];
      }
    }

    if (match?.symbol) {
      targetSymbol = match.symbol;
    }
  } catch {
    // fallback to constructed symbol
  }

  kotakState.activeTradingSymbol = trdSym;
  const hintLot = Number(record?.lotSz) >= 1 ? Number(record.lotSz) : null;
  switchChartSymbol(targetSymbol, hintLot);
}

function renderKotakPositions() {
  const active = kotakState.positions.filter((p) => normalizePositionQty(p) !== 0);
  posCountEl.textContent = String(active.length);

  let totalUnrealized = 0;
  let totalRealized = 0;

  for (const p of kotakState.positions) {
    totalRealized += Number(p.realisedPnl ?? p.rpnl ?? 0) || 0;
  }

  if (active.length === 0) {
    positionsTbody.innerHTML =
      '<tr><td colspan="8" class="table-empty">No open Kotak Neo positions.</td></tr>';
  } else {
    positionsTbody.innerHTML = '';
    for (const pos of active) {
      const qty = normalizePositionQty(pos);
      const isLong = qty > 0;
      const absQty = Math.abs(qty);
      const sym = pos.trdSym || pos.sym || '--';
      const avg = Number(pos.buyAvg ?? pos.sellAvg ?? pos.avgPrc ?? 0) || 0;
      const ltp =
        Number(pos.ltp ?? 0) ||
        (state.bars.length > 0 ? state.bars[state.bars.length - 1].close : avg);
      const pnl = Number(pos.urPnl ?? pos.mtm ?? (ltp - avg) * qty) || 0;
      totalUnrealized += pnl;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${sym}</td>
        <td class="${isLong ? 'side-long' : 'side-short'}">${isLong ? 'Long' : 'Short'}</td>
        <td>${absQty}</td>
        <td>${avg.toFixed(2)}</td>
        <td>${ltp.toFixed(2)}</td>
        <td class="${pnl >= 0 ? 'pnl-pos' : 'pnl-neg'}">${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}</td>
        <td>${pos.prod || 'NRML'}</td>
        <td><button type="button" class="object-remove" title="Close Position">✕</button></td>
      `;
      tr.addEventListener('click', (e) => {
        if (e.target.closest('.object-remove')) return;
        void openChartForKotakSymbol(pos);
      });
      tr.querySelector('.object-remove').addEventListener('click', async () => {
        try {
          await placeKotakOrder(kotakState, {
            am: 'NO',
            dq: '0',
            es: pos.exSeg || 'nse_fo',
            mp: '0',
            pc: pos.prod || 'NRML',
            pf: 'N',
            pr: '0',
            pt: 'MKT',
            qt: String(absQty),
            rt: 'DAY',
            tp: '0',
            ts: sym,
            tt: isLong ? 'S' : 'B',
          });
          appendKotakActivity(`Close order submitted for ${sym} (${absQty})`);
          void refreshKotakData();
        } catch (err) {
          appendKotakActivity(`Close failed: ${err.message}`);
        }
      });
      positionsTbody.appendChild(tr);
    }
  }

  brokerUnrealizedEl.textContent = `${totalUnrealized >= 0 ? '+' : ''}${totalUnrealized.toFixed(2)}`;
  brokerUnrealizedEl.className = totalUnrealized >= 0 ? 'up' : 'down';
  brokerRealizedEl.textContent = `${totalRealized >= 0 ? '+' : ''}${totalRealized.toFixed(2)}`;
  brokerRealizedEl.className = totalRealized >= 0 ? 'up' : 'down';
}

function isOpenOrderStatus(status = '') {
  const s = String(status).toLowerCase().trim();
  if (!s) return false;
  if (s === 'cancelled' || s === 'rejected' || s === 'complete' || s === 'traded') return false;
  return (
    s.includes('open') ||
    s.includes('pending') ||
    s.includes('req received') ||
    s.includes('after market')
  );
}

function renderKotakOrders() {
  ordCountEl.textContent = String(kotakState.orders.length);
  if (kotakState.orders.length === 0) {
    ordersTbody.innerHTML =
      '<tr><td colspan="8" class="table-empty">No Kotak Neo orders today.</td></tr>';
    return;
  }

  ordersTbody.innerHTML = '';
  for (const ord of kotakState.orders) {
    const sym = ord.trdSym || ord.sym || '--';
    const side = ord.trnsTp === 'B' ? 'Buy' : 'Sell';
    const qty = ord.qty ?? ord.fldQty ?? '--';
    const type = ord.prcTp || '--';
    const price = Number(ord.prc ?? ord.avgPrc ?? 0).toFixed(2);
    const status = ord.ordSt || ord.stat || '--';
    const orderId = ord.nOrdNo || ord.ordNo || '';
    const isOpen = isOpenOrderStatus(status);

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${sym}</td>
      <td class="${side === 'Buy' ? 'side-long' : 'side-short'}">${side}</td>
      <td>${qty}</td>
      <td>${type}</td>
      <td>${price}</td>
      <td>${status}</td>
      <td>${orderId}</td>
      <td>${isOpen && orderId ? '<button type="button" class="object-remove" title="Cancel Order">✕</button>' : '--'}</td>
    `;
    tr.addEventListener('click', (e) => {
      if (e.target.closest('.object-remove')) return;
      void openChartForKotakSymbol(ord);
    });
    const cancelBtn = tr.querySelector('.object-remove');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', async () => {
        try {
          await cancelKotakOrder(kotakState, orderId);
          appendKotakActivity(`Cancelled order ${orderId}`);
          void refreshKotakData();
        } catch (err) {
          appendKotakActivity(`Cancel failed: ${err.message}`);
        }
      });
    }
    ordersTbody.appendChild(tr);
  }
}

function isSameChartSymbol(record) {
  const trdSym = typeof record === 'string' ? record : record?.trdSym || record?.sym || '';
  if (!trdSym) return false;
  const activeShort = (state.symbol.includes(':') ? state.symbol.split(':')[1] : state.symbol).toUpperCase();
  const kotakShort = getKotakTradingSymbol().toUpperCase();
  const candidate = trdSym.toUpperCase();
  if (candidate === activeShort || candidate === kotakShort) return true;

  if (record && typeof record === 'object') {
    const base = String(record.sym || '').toUpperCase();
    const opt = String(record.optTp || '').toUpperCase();
    const strikeNum = Number(record.stkPrc);
    const strikeStr =
      Number.isFinite(strikeNum) && strikeNum > 0
        ? String(Math.round(strikeNum) === strikeNum ? Math.round(strikeNum) : strikeNum)
        : '';
    if (base && opt && strikeStr) {
      return activeShort.startsWith(base) && activeShort.endsWith(`${strikeStr}${opt}`);
    }
  }
  return false;
}

function updateChartPositionPnls(ltp) {
  if (!Number.isFinite(ltp)) return;
  let changed = false;
  for (const item of tradeOverlaysPrimitive.items) {
    if (item.kind !== 'position') continue;
    const pnl = (ltp - item.price) * item.qty;
    item.infoLabel = `${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}`;
    item.infoColor = pnl >= 0 ? '#089981' : '#f23645';
    changed = true;
  }
  if (changed) {
    tradeOverlaysPrimitive.refresh();
  }
}

function syncChartTradeOverlays() {
  if (Array.isArray(state.brokerPriceLines)) {
    for (const line of state.brokerPriceLines) {
      try {
        mainSeries?.removePriceLine(line);
      } catch {
        // ignore
      }
    }
  }
  state.brokerPriceLines = [];

  if (!mainSeries) {
    tradeOverlaysPrimitive.setItems([]);
    return;
  }

  const lastClose = state.bars.length > 0 ? state.bars[state.bars.length - 1].close : null;
  const items = [];

  // Active positions on current symbol
  for (const pos of kotakState.positions) {
    const qty = normalizePositionQty(pos);
    if (qty === 0) continue;
    const sym = pos.trdSym || pos.sym || '';
    if (!isSameChartSymbol(pos)) continue;

    const avg = Number(pos.buyAvg ?? pos.sellAvg ?? pos.avgPrc ?? 0) || 0;
    if (avg <= 0) continue;

    const isLong = qty > 0;
    const color = isLong ? '#2962ff' : '#f23645';
    const line = mainSeries.createPriceLine({
      price: avg,
      color,
      lineWidth: 1,
      lineStyle: LineStyle.Solid,
      axisLabelVisible: true,
      priceLineVisible: false,
      title: '',
    });
    state.brokerPriceLines.push(line);

    const ltp = Number(pos.ltp ?? 0) || lastClose || avg;
    const pnl = Number(pos.urPnl ?? pos.mtm ?? (ltp - avg) * qty) || 0;

    items.push({
      kind: 'position',
      price: avg,
      qty,
      isBuy: isLong,
      qtyLabel: `${qty > 0 ? '+' : ''}${qty}`,
      infoLabel: `${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}`,
      infoColor: pnl >= 0 ? '#089981' : '#f23645',
      hoveredClose: false,
      onClose: async () => {
        try {
          await placeKotakOrder(kotakState, {
            am: 'NO',
            dq: '0',
            es: pos.exSeg || 'nse_fo',
            mp: '0',
            pc: pos.prod || 'NRML',
            pf: 'N',
            pr: '0',
            pt: 'MKT',
            qt: String(Math.abs(qty)),
            rt: 'DAY',
            tp: '0',
            ts: sym,
            tt: isLong ? 'S' : 'B',
          });
          appendKotakActivity(`Close order submitted for ${sym}`);
          void refreshKotakData();
        } catch (err) {
          appendKotakActivity(`Close failed: ${err.message}`);
        }
      },
    });
  }

  // Open pending orders on current symbol
  for (const ord of kotakState.orders) {
    if (!isSameChartSymbol(ord)) continue;
    const status = String(ord.ordSt || ord.stat || '').toLowerCase();
    if (!isOpenOrderStatus(status)) continue;

    const price = Number(ord.prc ?? ord.trgPrc ?? 0) || 0;
    if (price <= 0) continue;

    const isBuy = ord.trnsTp === 'B';
    const qty = ord.qty ?? ord.fldQty ?? '';
    const orderId = ord.nOrdNo || ord.ordNo || '';
    const color = isBuy ? '#2962ff' : '#f23645';

    const line = mainSeries.createPriceLine({
      price,
      color,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      priceLineVisible: false,
      title: '',
    });
    state.brokerPriceLines.push(line);

    items.push({
      kind: 'order',
      price,
      qty: Number(qty) || 0,
      isBuy,
      qtyLabel: `${isBuy ? 'BUY' : 'SELL'} ${qty}`,
      infoLabel: `${ord.prcTp || 'LMT'} @ ${price.toFixed(2)}`,
      infoColor: '#d1d4dc',
      hoveredClose: false,
      onClose: async () => {
        if (!orderId) return;
        try {
          await cancelKotakOrder(kotakState, orderId);
          appendKotakActivity(`Cancelled order ${orderId}`);
          void refreshKotakData();
        } catch (err) {
          appendKotakActivity(`Cancel failed: ${err.message}`);
        }
      },
    });
  }

  tradeOverlaysPrimitive.setItems(items);
}

async function refreshKotakData() {
  if (!kotakState.envConfigured && (!kotakState.token || !kotakState.sid)) return;
  try {
    const [positions, orders] = await Promise.all([
      fetchKotakPositions(kotakState),
      fetchKotakOrders(kotakState),
    ]);
    kotakState.positions = positions;
    kotakState.orders = orders;
    renderKotakPositions();
    renderKotakOrders();
    syncChartTradeOverlays();
  } catch (err) {
    appendKotakActivity(`Sync error: ${err.message}`);
  }
}

function connectKotakOrders({ token = '', sid = '', baseUrl = 'https://cis.kotaksecurities.com' }) {
  kotakState.stopStream?.();
  kotakState.token = token;
  kotakState.sid = sid;
  kotakState.baseUrl = baseUrl;

  kotakState.stopStream = startKotakOrderStream({
    token,
    sid,
    baseUrl,
    onStatus: (status, message) => {
      setKotakOrderStatus(status, message);
      appendKotakActivity(message);
    },
    onOrder: (order) => {
      appendKotakActivity(`Order update: ${order.trdSym || order.nOrdNo || ''} ${order.ordSt || ''}`);
      void refreshKotakData();
    },
    onPosition: (pos) => {
      appendKotakActivity(`Position update: ${pos.trdSym || ''}`);
      void refreshKotakData();
    },
    onActivity: (ev) => {
      appendKotakActivity(`${ev.kind}: ${JSON.stringify(ev.data || ev.text).slice(0, 90)}`);
    },
    onError: (msg) => {
      setKotakOrderStatus('error', msg);
      appendKotakActivity(`Error: ${msg}`);
    },
  });

  void refreshKotakData();
}

brokerToggleBtn.addEventListener('click', () => {
  const isHidden = brokerBody.classList.toggle('hidden');
  brokerChevron.textContent = isHidden ? '⌃' : '⌄';
});

document.querySelectorAll('[data-broker-tab]').forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.brokerTab;
    document.querySelectorAll('[data-broker-tab]').forEach((t) => {
      t.classList.toggle('active', t === tab);
    });
    document.getElementById('broker-tab-positions').classList.toggle('hidden', target !== 'positions');
    document.getElementById('broker-tab-orders').classList.toggle('hidden', target !== 'orders');
    document.getElementById('broker-tab-activity').classList.toggle('hidden', target !== 'activity');
  });
});

kotakConnectBtn.addEventListener('click', () => {
  kotakModal.classList.remove('hidden');
});

kotakClose.addEventListener('click', () => {
  kotakModal.classList.add('hidden');
});

kotakModal.addEventListener('click', (e) => {
  if (e.target === kotakModal) kotakModal.classList.add('hidden');
});

kotakRefreshBtn.addEventListener('click', () => {
  void refreshKotakData();
});

kotakDisconnectBtn.addEventListener('click', () => {
  kotakState.stopStream?.();
  kotakState.stopStream = null;
  setKotakOrderStatus('disconnected', 'Disconnected');
  kotakModal.classList.add('hidden');
});

kotakForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const token = kotakTokenEl.value.trim();
  const sid = kotakSidEl.value.trim();
  const baseUrl = kotakBaseUrlEl.value.trim() || 'https://cis.kotaksecurities.com';
  if (!token || !sid) {
    setKotakOrderStatus('error', 'Both NEO_TOKEN and NEO_SID are required.');
    return;
  }
  connectKotakOrders({ token, sid, baseUrl });
  kotakModal.classList.add('hidden');
  brokerBody.classList.remove('hidden');
  brokerChevron.textContent = '⌄';
});

async function initApp() {
  const savedTheme = localStorage.getItem('tv_theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    applyTheme(savedTheme);
  }
  resetChartSeries();
  try {
    const res = await fetch('/fyers-config');
    if (res.ok) {
      const cfg = await res.json();
      state.envConfigured = Boolean(cfg.configured);
      if (cfg.symbol) {
        fyersSymbolEl.value = cfg.symbol;
        state.symbol = cfg.symbol;
        updateSymbolPillLabel(cfg.symbol);
        void syncLotSizeForSymbol(cfg.symbol);
      }
      if (cfg.configured) {
        startFyersConnection({
          auth: '',
          symbol: state.symbol,
        });
      } else {
        setFyersStatus('disconnected', 'Set FYERS_TOKEN in .env or connect via FYERS');
      }
    }
  } catch {
    setFyersStatus('disconnected', 'Set FYERS_TOKEN in .env or connect via FYERS');
  }

  try {
    const kRes = await fetch('/kotak-order-config');
    if (kRes.ok) {
      const kCfg = await kRes.json();
      kotakState.envConfigured = Boolean(kCfg.configured);
      if (kCfg.baseUrl) kotakBaseUrlEl.value = kCfg.baseUrl;
      if (kCfg.configured) {
        connectKotakOrders({ baseUrl: kCfg.baseUrl });
      }
    }
  } catch {
    // /kotak-order-config unavailable
  }
}

void initApp();
