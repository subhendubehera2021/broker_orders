import './styles/main.css';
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
} from './chart/data.js';
import {
  DEFAULT_FYERS_APP_ID,
  FYERS_PRESETS,
  SECONDARY_FYERS_APP_ID,
  applyTickToBars,
  buildFyersAuth,
  fetchBrintoFyersSession,
  fetchFyersHistory,
  fetchFyersOptionChain,
  fetchFyersProfile,
  openFyersLoginTab,
  setFyersLoginConfirmHandler,
  startFyersFeed,
} from './brokers/fyers/feed.js';
import {
  cancelKotakOrder,
  fetchBrintoKotakSession,
  fetchKotakHistory,
  fetchKotakOptionChain,
  fetchKotakOrders,
  fetchKotakPositions,
  loginBrintoKotakWithTotp,
  modifyBrintoKotakOrder,
  placeBrintoKotakOrder,
  placeKotakOrder,
  startKotakOrderStream,
} from './brokers/kotak/orders.js';
import { DEFAULT_LS_CONFIG, LiquiditySwingsPrimitive, computeLiquiditySwings } from './indicators/liquidity-swings.js';
import { DEFAULT_SMC_CONFIG, SmartMoneyConceptsPrimitive } from './indicators/smart-money-concepts.js';
import { DEFAULT_BPB_CONFIG, BullishPinBarPrimitive } from './indicators/bullish-pin-bar.js';
import { TradeOverlaysPrimitive } from './chart/trade-overlays.js';

const THEMES = {
  dark: {
    background: '#000000',
    textColor: '#d1d4dc',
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
  timeframe: '1m',
  feedSource: localStorage.getItem('tv_feed_source') === 'fyers' ? 'fyers' : 'kotak',
  chartType: 'candlestick',
  theme: 'dark',
  showVolume: false,
  showSma: false,
  showEma: false,
  showBb: false,
  showVwap: false,
  showLiquiditySwings: true,
  showSmartMoneyConcepts: true,
  showBullishPinBar: true,
  autoLiquiditySwingOrder: false,
  scaleMode: 'normal',
  activeTool: 'crosshair',
  magnetMode: false,
  keepDrawing: false,
  lockDrawings: false,
  hideDrawings: false,
  pendingPoint: null,
  priceLines: [],
  isLive: true,
  symbol: 'NSE:NIFTY50-INDEX',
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
const toastContainer = document.getElementById('toast-container');
const orderSizePopover = document.getElementById('order-size-popover');
const ospCloseBtn = document.getElementById('osp-close-btn');
const ospLotHint = document.getElementById('osp-lot-hint');
const ospQtyInput = document.getElementById('osp-qty-input');
const ospValueReadout = document.getElementById('osp-value-readout');
const ospMinusLotBtn = document.getElementById('osp-minus-lot');
const ospPlusLotBtn = document.getElementById('osp-plus-lot');
const ospLotsCount = document.getElementById('osp-lots-count');
const ospMarginVal = document.getElementById('osp-margin-val');
const ospApplyBtn = document.getElementById('osp-apply-btn');

const sellPriceEl = document.getElementById('sell-price');
const buyPriceEl = document.getElementById('buy-price');
const orderQtyEl = document.getElementById('order-qty');
const quickSellBtn = document.getElementById('quick-sell-btn');
const quickBuyBtn = document.getElementById('quick-buy-btn');

const quickSymbolBtn = document.getElementById('quick-symbol-btn');
const tfDropdownBtn = document.getElementById('tf-dropdown-btn');
const tfPopover = document.getElementById('tf-popover');
const tfSearchInput = document.getElementById('tf-search-input');
const tfSectionsEl = document.getElementById('tf-sections');
const indicatorsBtn = document.getElementById('indicators-btn');
const quickOptionsBtn = document.getElementById('quick-options-btn');
const indicatorsModal = document.getElementById('indicators-modal');
const indicatorsCloseBtn = document.getElementById('indicators-close-btn');
const indSearchInput = document.getElementById('ind-search-input');
const indSidebar = document.getElementById('ind-sidebar');
const indScriptList = document.getElementById('ind-script-list');
const activeIndicatorsStrip = document.getElementById('active-indicators-strip');
const lsConfigModal = document.getElementById('ls-config-modal');
const lsCloseBtn = document.getElementById('ls-close-btn');
const lsCancelBtn = document.getElementById('ls-cancel-btn');
const lsConfigForm = document.getElementById('ls-config-form');
const lsResetBtn = document.getElementById('ls-reset-btn');
const lsLengthEl = document.getElementById('ls-length');
const lsAreaEl = document.getElementById('ls-area');
const lsFilterByEl = document.getElementById('ls-filter-by');
const lsFilterValEl = document.getElementById('ls-filter-val');
const lsShowTopEl = document.getElementById('ls-show-top');
const lsTopCssEl = document.getElementById('ls-top-css');
const lsShowBtmEl = document.getElementById('ls-show-btm');
const lsBtmCssEl = document.getElementById('ls-btm-css');
const lsLabelSizeEl = document.getElementById('ls-label-size');
const autoLsOrderBtn = document.getElementById('auto-ls-order-btn');
const undoBtn = document.getElementById('undo-btn');
const redoBtn = document.getElementById('redo-btn');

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
const railAlertsBtn = document.getElementById('rail-alerts-btn');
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
const brokerMaximizeBtn = document.getElementById('broker-maximize-btn');
const brokerRightToggleBtn = document.getElementById('broker-right-toggle-btn');
const kotakDot = document.getElementById('kotak-dot');
const kotakStatusLabel = document.getElementById('kotak-status-label');
const brokerUnrealizedEl = document.getElementById('broker-unrealized');
const brokerRealizedEl = document.getElementById('broker-realized');
const pnlVisibilityBtn = document.getElementById('pnl-visibility-btn');
let hidePnl = localStorage.getItem('tv_hide_pnl') === '1';

function updatePnlEyeBtn() {
  if (!pnlVisibilityBtn) return;
  pnlVisibilityBtn.title = hidePnl ? 'Show PnL' : 'Hide PnL';
  pnlVisibilityBtn.innerHTML = hidePnl
    ? '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13.4 13.4A7.6 7.6 0 0 1 9 13.5C4.2 13.5 1.5 9 1.5 9a13.3 13.3 0 0 1 3.1-3.4M7.4 4.7A6.8 6.8 0 0 1 9 4.5c4.8 0 7.5 4.5 7.5 4.5a13.4 13.4 0 0 1-1.6 2.1"/><path d="M7.6 7.6a2.2 2.2 0 0 0 2.8 2.8"/><path d="M2.5 2.5l13 13"/></svg>'
    : '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 9s2.7-4.5 7.5-4.5S16.5 9 16.5 9s-2.7 4.5-7.5 4.5S1.5 9 1.5 9z"/><circle cx="9" cy="9" r="2.2"/></svg>';
}

if (pnlVisibilityBtn) {
  updatePnlEyeBtn();
  pnlVisibilityBtn.addEventListener('click', () => {
    hidePnl = !hidePnl;
    localStorage.setItem('tv_hide_pnl', hidePnl ? '1' : '0');
    updatePnlEyeBtn();
    renderKotakPositions();
  });
}
const kotakConnectBtn = document.getElementById('kotak-connect-btn');
const kotakRefreshBtn = document.getElementById('kotak-refresh-btn');
const kotakLogoutBtn = document.getElementById('kotak-logout-btn');
const kotakDisconnectConfirmModal = document.getElementById('kotak-disconnect-confirm-modal');
const kotakDisconnectConfirmClose = document.getElementById('kotak-disconnect-confirm-close');
const kotakDisconnectCancelBtn = document.getElementById('kotak-disconnect-cancel-btn');
const kotakDisconnectConfirmBtn = document.getElementById('kotak-disconnect-confirm-btn');
const posCountEl = document.getElementById('pos-count');
const ordCountEl = document.getElementById('ord-count');
const positionsTbody = document.getElementById('positions-tbody');
const ordersTbody = document.getElementById('orders-tbody');
const kotakActivityLog = document.getElementById('kotak-activity-log');
const candlesActivityLog = document.getElementById('candles-activity-log');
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
    fontSize: 12,
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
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
    vertLines: { color: THEMES.dark.gridColor, style: LineStyle.Solid },
    horzLines: { color: THEMES.dark.gridColor, style: LineStyle.Solid },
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
    minimumWidth: 68,
    ticksVisible: false,
    tickMarkDensity: 5.5,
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

chartContainer.addEventListener(
  'wheel',
  (e) => {
    const rect = chartContainer.getBoundingClientRect();
    const priceScale = chart.priceScale('right');
    const scaleWidth = priceScale.width() || 74;
    if (e.clientX < rect.right - scaleWidth) return;

    e.preventDefault();
    e.stopPropagation();

    const range = priceScale.getVisibleRange();
    if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to) || range.to <= range.from) {
      return;
    }

    const span = range.to - range.from;
    const factor = e.deltaY < 0 ? 0.85 : 1 / 0.85;
    const nextSpan = Math.max(0.05, span * factor);
    const mid = (range.from + range.to) / 2;

    priceScale.applyOptions({ autoScale: false });
    priceScale.setVisibleRange({
      from: mid - nextSpan / 2,
      to: mid + nextSpan / 2,
    });
  },
  { passive: false, capture: true },
);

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
  legendSymbolEl.textContent = `${state.symbol} · ${state.timeframe} · ${state.feedSource === 'kotak' ? 'KOTAK' : 'FYERS'}`;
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

  legendSymbolEl.textContent = `${state.symbol} · ${state.timeframe} · ${state.feedSource === 'kotak' ? 'KOTAK' : 'FYERS'}`;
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
    return false;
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

function loadLsConfig() {
  try {
    const raw = localStorage.getItem('tv_ls_config');
    return raw ? { ...DEFAULT_LS_CONFIG, ...JSON.parse(raw) } : { ...DEFAULT_LS_CONFIG };
  } catch {
    return { ...DEFAULT_LS_CONFIG };
  }
}

function loadSmcConfig() {
  try {
    const raw = localStorage.getItem('tv_smc_config');
    return raw ? { ...DEFAULT_SMC_CONFIG, ...JSON.parse(raw) } : { ...DEFAULT_SMC_CONFIG };
  } catch {
    return { ...DEFAULT_SMC_CONFIG };
  }
}

function loadBpbConfig() {
  try {
    const raw = localStorage.getItem('tv_bpb_config');
    return raw ? { ...DEFAULT_BPB_CONFIG, ...JSON.parse(raw) } : { ...DEFAULT_BPB_CONFIG };
  } catch {
    return { ...DEFAULT_BPB_CONFIG };
  }
}

let lsConfig = loadLsConfig();
let smcConfig = loadSmcConfig();
let bpbConfig = loadBpbConfig();
const countdownPrimitive = new CountdownAxisPrimitive();
const tradeOverlaysPrimitive = new TradeOverlaysPrimitive();
const liquiditySwingsPrimitive = new LiquiditySwingsPrimitive(lsConfig);
const smartMoneyConceptsPrimitive = new SmartMoneyConceptsPrimitive(smcConfig);
const bullishPinBarPrimitive = new BullishPinBarPrimitive(bpbConfig);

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
    mainSeries.detachPrimitive(liquiditySwingsPrimitive);
    mainSeries.detachPrimitive(smartMoneyConceptsPrimitive);
    mainSeries.detachPrimitive(bullishPinBarPrimitive);
    chart.removeSeries(mainSeries);
  }

function priceAutoscaleProvider(original) {
  const res = original();
  if (res && res.priceRange) {
    const { minValue, maxValue } = res.priceRange;
    if (Number.isFinite(minValue) && Number.isFinite(maxValue) && maxValue < 500) {
      const span = maxValue - minValue;
      const minSpan = 50;
      if (span < minSpan) {
        const mid = (minValue + maxValue) / 2;
        res.priceRange = {
          minValue: Math.max(0, mid - minSpan / 2),
          maxValue: mid + minSpan / 2,
        };
      }
    }
  }
  return res;
}

  if (state.chartType === 'candlestick') {
    const cs = getEffectiveChartColors();
    mainSeries = chart.addSeries(CandlestickSeries, {
      upColor: cs.upColor,
      downColor: cs.downColor,
      borderVisible: false,
      wickUpColor: cs.upColor,
      wickDownColor: cs.downColor,
      lastValueVisible: false,
      autoscaleInfoProvider: priceAutoscaleProvider,
    });
  } else if (state.chartType === 'bar') {
    const cs = getEffectiveChartColors();
    mainSeries = chart.addSeries(BarSeries, {
      upColor: cs.upColor,
      downColor: cs.downColor,
      lastValueVisible: false,
      autoscaleInfoProvider: priceAutoscaleProvider,
    });
  } else if (state.chartType === 'area') {
    mainSeries = chart.addSeries(AreaSeries, {
      lineColor: '#2962ff',
      topColor: 'rgba(41, 98, 255, 0.35)',
      bottomColor: 'rgba(41, 98, 255, 0.02)',
      lineWidth: 2,
      lastValueVisible: false,
      autoscaleInfoProvider: priceAutoscaleProvider,
    });
  } else {
    mainSeries = chart.addSeries(LineSeries, {
      color: '#2962ff',
      lineWidth: 2,
      lastValueVisible: false,
      autoscaleInfoProvider: priceAutoscaleProvider,
    });
  }

  countdownPrimitive.chartType = state.chartType;
  countdownPrimitive.bars = state.bars;
  mainSeries.attachPrimitive(countdownPrimitive);
  mainSeries.attachPrimitive(tradeOverlaysPrimitive);
  liquiditySwingsPrimitive.visible = state.showLiquiditySwings;
  mainSeries.attachPrimitive(liquiditySwingsPrimitive);
  smartMoneyConceptsPrimitive.visible = state.showSmartMoneyConcepts;
  mainSeries.attachPrimitive(smartMoneyConceptsPrimitive);
  bullishPinBarPrimitive.visible = state.showBullishPinBar;
  mainSeries.attachPrimitive(bullishPinBarPrimitive);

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

  liquiditySwingsPrimitive.setBars(state.bars);
  smartMoneyConceptsPrimitive.setBars(state.bars);
  bullishPinBarPrimitive.setBars(state.bars);

  if (state.bars.length > 0) {
    updateHeaderTicker();
    updateLegend(state.bars[state.bars.length - 1]);
  } else {
    resetLegendAndTicker();
  }
  countdownPrimitive.bars = state.bars;
  countdownPrimitive.refresh();
  updatePriceCountdownPill();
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
  if (state.showLiquiditySwings) {
    liquiditySwingsPrimitive.setBars(state.bars);
  }
  if (state.showSmartMoneyConcepts) {
    smartMoneyConceptsPrimitive.setBars(state.bars);
  }
  if (state.showBullishPinBar) {
    bullishPinBarPrimitive.setBars(state.bars);
  }
  if (state.autoLiquiditySwingOrder) {
    void maybePlaceAutoLiquiditySwingOrder(false);
  }

  updateHeaderTicker();
  updateLegend(bar);
  countdownPrimitive.bars = state.bars;
  countdownPrimitive.refresh();
  updateChartPositionPnls(bar.close);
  evaluateLocalBracketsOnTick(bar.close);
}

function setFyersStatus(status, message) {
  if (fyersDot) {
    fyersDot.classList.remove('connected', 'connecting', 'error');
  }
  fyersStatusMsg.classList.remove('connected', 'error', 'neutral');
  if (toggleLiveBtn) {
    toggleLiveBtn.classList.remove('live-active', 'is-connecting', 'is-reconnect');
  }

  if (status === 'connected') {
    fyersDot?.classList.add('connected');
    fyersStatusMsg.classList.add('connected');
    if (fyersBtnLabel) fyersBtnLabel.textContent = 'FYERS Live';
    toggleLiveBtn?.classList.add('live-active');
    if (liveLabelEl) liveLabelEl.textContent = 'Live';
    if (toggleLiveBtn) toggleLiveBtn.title = message || 'WebSocket Live · Click to Reconnect';
  } else if (status === 'connecting') {
    fyersDot?.classList.add('connecting');
    fyersStatusMsg.classList.add('neutral');
    if (fyersBtnLabel) fyersBtnLabel.textContent = 'Connecting...';
    toggleLiveBtn?.classList.add('is-connecting');
    if (liveLabelEl) liveLabelEl.textContent = 'Connecting';
    if (toggleLiveBtn) toggleLiveBtn.title = message || 'Connecting...';
  } else if (status === 'error') {
    fyersDot?.classList.add('error');
    fyersStatusMsg.classList.add('error');
    if (fyersBtnLabel) fyersBtnLabel.textContent = 'FYERS Error';
    toggleLiveBtn?.classList.add('is-reconnect');
    if (liveLabelEl) liveLabelEl.textContent = 'Reconnect';
    if (toggleLiveBtn) toggleLiveBtn.title = message || 'Connection Error · Click to Reconnect';
  } else {
    fyersStatusMsg.classList.add('neutral');
    if (fyersBtnLabel) fyersBtnLabel.textContent = 'FYERS';
    toggleLiveBtn?.classList.add('is-reconnect');
    if (liveLabelEl) liveLabelEl.textContent = 'Reconnect';
    if (toggleLiveBtn) toggleLiveBtn.title = message || 'Disconnected · Click to Reconnect';
  }

  fyersStatusMsg.textContent = message;
  updateTradePillUI?.();
}

function stopFyersConnection() {
  if (state.stopFeed) {
    state.stopFeed();
    state.stopFeed = null;
  }
}

function fitTodayCandles() {
  if (!state.bars || state.bars.length === 0) {
    chart.timeScale().fitContent();
    return;
  }
  const lastIdx = state.bars.length - 1;
  const maxVisibleBars = 198;
  const fromIdx = Math.max(0, lastIdx - (maxVisibleBars - 1));
  const count = Math.max(1, lastIdx - fromIdx + 1);
  const rightPad = Math.max(2, Math.round(count / 19));

  chart.timeScale().setVisibleLogicalRange({
    from: fromIdx - 1,
    to: lastIdx + rightPad,
  });
}

const KOTAK_INDEX_NEOSYMBOL = {
  'NSE:NIFTY50-INDEX': 'nse_cm|Nifty 50',
  'NSE:NIFTYBANK-INDEX': 'nse_cm|Nifty Bank',
  'NSE:FINNIFTY-INDEX': 'nse_cm|Nifty Fin Service',
  'NSE:MIDCPNIFTY-INDEX': 'nse_cm|NIFTY MID SELECT',
  'NSE:NIFTYMIDSELECT-INDEX': 'nse_cm|NIFTY MID SELECT',
  'NSE:INDIAVIX-INDEX': 'nse_cm|India VIX',
  'BSE:SENSEX-INDEX': 'bse_cm|SENSEX',
  'BSE:BANKEX-INDEX': 'bse_cm|BANKEX',
};

const kotakNeoSymbolCache = new Map();

async function resolveKotakNeoSymbol(symbolStr) {
  const upper = String(symbolStr || '').trim().toUpperCase();
  if (KOTAK_INDEX_NEOSYMBOL[upper]) {
    return KOTAK_INDEX_NEOSYMBOL[upper];
  }
  if (kotakNeoSymbolCache.has(upper)) {
    return kotakNeoSymbolCache.get(upper);
  }

  const matched =
    kotakState.orders.find((o) => isSameChartSymbol(o) && o.exSeg && o.tok) ||
    kotakState.positions.find((p) => isSameChartSymbol(p) && p.exSeg && p.tok);
  if (matched) {
    const seg = String(matched.exSeg).toLowerCase();
    if (
      seg === 'nse_cm' ||
      seg === 'nse_fo' ||
      seg === 'bse_cm' ||
      seg === 'bse_fo' ||
      seg === 'mcx_fo'
    ) {
      return `${seg}|${matched.tok}`;
    }
  }

  try {
    const infoRes = await fetch(`/fyers-symbol-info?symbol=${encodeURIComponent(symbolStr)}`);
    if (infoRes.ok) {
      const info = await infoRes.json();
      if (info?.neosymbol) return info.neosymbol;
    }
  } catch {
    // ignore
  }

  const fyersAuth = state.auth || state.envAuth;
  if (fyersAuth) {
    try {
      const res = await fetch('/fyers-api/data/symbol-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: fyersAuth,
        },
        body: JSON.stringify({ symbols: [symbolStr] }),
      });
      if (res.ok) {
        const json = await res.json();
        const rawTok = json?.validSymbol?.[symbolStr];
        if (rawTok) {
          const prefixMap = {
            1010: 'nse_cm',
            1011: 'nse_fo',
            1210: 'bse_cm',
            1211: 'bse_fo',
            1120: 'mcx_fo',
          };
          const seg = prefixMap[rawTok.slice(0, 4)];
          const tok = String(parseInt(rawTok.slice(10), 10));
          if (seg && tok && tok !== 'NaN') {
            return `${seg}|${tok}`;
          }
        }
      }
    } catch {
      // ignore resolution error
    }
  }
  return null;
}

function startKotakMarketFeed({ symbol, timeframe, onHistory, onTick, onStatus, onError }) {
  let stopped = false;
  let ws = null;
  let reconnectTimer = null;

  const token = (kotakState.chartToken || kotakState.token || kotakState.envToken || '').trim();
  const sid = (kotakState.chartSid || kotakState.sid || kotakState.envSid || '').trim();
  const baseUrl = (kotakState.chartBaseUrl || kotakState.baseUrl || 'https://cis.kotaksecurities.com')
    .trim()
    .replace(/\/+$/, '');

  (async () => {
    onStatus?.('connecting', `Loading ${symbol} data (Kotak)...`);
    let loadedHistory = false;

    const historyToken = (kotakState.marketToken || token).trim();
    if (historyToken) {
      try {
        const neosymbol = await resolveKotakNeoSymbol(symbol);
        if (neosymbol && !stopped) {
          const kBars = await fetchKotakHistory({ token: historyToken, baseUrl, neosymbol, timeframe });
          if (!stopped && kBars.length > 0) {
            loadedHistory = true;
            onHistory?.(kBars);
          }
        } else if (!neosymbol && !stopped) {
          appendCandlesActivity(`Kotak history skipped: unsupported neosymbol for ${symbol}`);
        }
      } catch (err) {
        appendCandlesActivity(`Kotak history error: ${err.message}`);
        if (!stopped) onError?.(err.message);
      }
    }
    if (stopped) return;

    if (!loadedHistory) {
      const matchedPos = kotakState.positions.find((p) => isSameChartSymbol(p));
      const matchedOrd = kotakState.orders.find((o) => isSameChartSymbol(o));
      const seedPrice =
        Number(matchedPos?.ltp ?? matchedPos?.buyAvg ?? matchedPos?.avgPrc ?? matchedOrd?.prc ?? matchedOrd?.trgPrc ?? 0) ||
        0;
      if (seedPrice > 0) {
        const nowSec = Math.floor(Date.now() / 1000);
        const step = TIMEFRAME_SECONDS[timeframe] || 60;
        const barTime = nowSec - (nowSec % step);
        onHistory?.([
          {
            time: barTime,
            open: seedPrice,
            high: seedPrice,
            low: seedPrice,
            close: seedPrice,
            volume: 0,
          },
        ]);
      }
    }

    if (!token || !sid) {
      onError?.('Connect Kotak Neo (NEO_TOKEN & NEO_SID) for Kotak WS');
      return;
    }

    let wsUrl;
    try {
      const u = new URL(baseUrl);
      u.protocol = u.protocol === 'http:' ? 'ws:' : 'wss:';
      u.pathname = '/realtime';
      u.search = '';
      u.hash = '';
      wsUrl = u.toString();
    } catch (err) {
      onError?.(err?.message || 'Invalid Kotak Base URL');
      return;
    }

    const openKotakWs = () => {
      if (stopped) return;
      try {
        ws = new WebSocket(wsUrl);
      } catch (err) {
        onError?.(err?.message || 'Failed to open Kotak WS');
        return;
      }
      ws.onopen = () => {
        if (stopped) return;
        ws.send(`{type:cn,Authorization:${token},Sid:${sid},src:WEB}`);
      };
      ws.onmessage = (ev) => {
        if (stopped) return;
        let msg;
        try {
          msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
        } catch {
          return;
        }
        if (msg?.type === 'cn' || msg?.ak === 'ok') {
          onStatus?.('connected', `Kotak WS live · ${symbol}`);
          return;
        }
        const payload = msg?.data || msg;
        const ltp = Number(payload?.ltp ?? payload?.lp ?? payload?.lastPrice);
        if (Number.isFinite(ltp) && ltp > 0) {
          onTick?.({
            ltp,
            open: Number(payload?.open) || ltp,
            high: Number(payload?.high) || ltp,
            low: Number(payload?.low) || ltp,
            close: ltp,
            volume: Number(payload?.volume) || 0,
            timestampSec: Math.floor(Date.now() / 1000),
          });
        }
      };
      ws.onerror = () => {
        if (!stopped) onError?.('Kotak WS error');
      };
      ws.onclose = () => {
        if (stopped) return;
        onStatus?.('disconnected', 'Kotak WS closed');
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(openKotakWs, 4000);
      };
    };

    openKotakWs();
  })();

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

function startFyersConnection({ auth = '', symbol, silent = false }) {
  stopFyersConnection();
  state.symbol = symbol;
  state.auth = auth || state.envAuth || '';
  if (!silent) {
    resetChartSeries();
    applyChartColorSettings(false);
  }
  let fyersDisconnectAlerted = false;
  let firstTickLogged = false;
  let lastLoggedBarTime = null;

  appendCandlesActivity(`Connecting ${symbol} (${state.timeframe}, ${state.feedSource.toUpperCase()})`);

  const feedStarter = state.feedSource === 'kotak' ? startKotakMarketFeed : startFyersFeed;
  state.stopFeed = feedStarter({
    auth: state.auth,
    symbol,
    timeframe: state.timeframe,
    onHistory: (bars) => {
      state.bars = bars;
      syncSeriesData();
      syncChartTradeOverlays();
      if (!silent) {
        fitTodayCandles();
      }
      appendCandlesActivity(`History loaded: ${bars.length} candles for ${symbol} (${state.timeframe})`);
    },
    onTick: (tick) => {
      if (!state.isLive) return;
      const { bar } = applyTickToBars(state.bars, tick, state.timeframe);
      pushLiveBarToChart(bar);
      if (!firstTickLogged) {
        firstTickLogged = true;
        lastLoggedBarTime = bar.time;
        appendCandlesActivity(`Live tick: ${symbol} @ ${Number(tick.ltp).toFixed(2)}`);
      } else if (bar.time !== lastLoggedBarTime) {
        lastLoggedBarTime = bar.time;
        appendCandlesActivity(`New ${state.timeframe} candle: ${symbol} O:${Number(bar.open).toFixed(2)}`);
      }
      if (state.bars.length === 1) {
        chart.timeScale().fitContent();
      }
    },
    onStatus: (status, message) => {
      setFyersStatus(status, message);
      appendCandlesActivity(`${status}: ${message}`);
      if (status === 'connected' && !String(message || '').includes('Quote fallback')) {
        fyersDisconnectAlerted = false;
      } else if (status === 'disconnected' && !fyersDisconnectAlerted) {
        fyersDisconnectAlerted = true;
        showToast({
          title: `${state.feedSource === 'kotak' ? 'Kotak' : 'FYERS'} WebSocket Disconnected`,
          message: message || 'Reconnecting...',
          type: 'error',
          duration: 5000,
        });
      }
    },
    onError: (msg) => {
      setFyersStatus('error', msg);
      appendCandlesActivity(`Error: ${msg}`);
      if (state.feedSource === 'fyers' && /could not authenticate|-16/i.test(String(msg || ''))) {
        void openFyersLoginTab().catch(() => {});
      }
      if (!fyersDisconnectAlerted) {
        fyersDisconnectAlerted = true;
        showToast({
          title: `${state.feedSource === 'kotak' ? 'Kotak' : 'FYERS'} WebSocket Error`,
          message: msg || 'Stream error',
          type: 'error',
          duration: 5000,
        });
      }
    },
  });
}

const feedSourceSwitch = document.getElementById('feed-source-switch');
if (feedSourceSwitch) {
  feedSourceSwitch.querySelectorAll('[data-feed-source]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.feedSource === state.feedSource);
    btn.addEventListener('click', () => {
      const next = btn.dataset.feedSource === 'kotak' ? 'kotak' : 'fyers';
      if (state.feedSource === next) return;
      state.feedSource = next;
      localStorage.setItem('tv_feed_source', next);
      feedSourceSwitch.querySelectorAll('[data-feed-source]').forEach((el) => {
        el.classList.toggle('active', el === btn);
      });
      if (fyersBtnLabel) {
        fyersBtnLabel.textContent = next === 'kotak' ? 'Kotak' : 'FYERS';
      }
      switchChartSymbol(state.symbol);
    });
  });
  if (fyersBtnLabel) {
    fyersBtnLabel.textContent = state.feedSource === 'kotak' ? 'Kotak' : 'FYERS';
  }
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

fyersBtn?.addEventListener('click', () => {
  fyersModal.classList.remove('hidden');
});

quickSymbolBtn.addEventListener('click', () => {
  showSearchListView();
  symbolSearchInput.value = '';
  symbolSearchModal.classList.remove('hidden');
  symbolSearchInput.focus();
  void runFyersSymbolSearch();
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

const CHART_COLOR_PRESETS = {
  default: {
    preset: 'default',
    upColor: '#089981',
    downColor: '#f23645',
    background: '#000000',
    gridColor: '#121316',
  },
  charcoal: {
    preset: 'charcoal',
    upColor: '#089981',
    downColor: '#f23645',
    background: '#0f1012',
    gridColor: '#1f2228',
  },
  'tv-navy': {
    preset: 'tv-navy',
    upColor: '#089981',
    downColor: '#f23645',
    background: '#131722',
    gridColor: '#1e222d',
  },
};

function loadChartColorSettings() {
  try {
    const raw = localStorage.getItem('tv_chart_colors');
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...CHART_COLOR_PRESETS.default, ...parsed };
    }
  } catch {
    // ignore
  }
  return { ...CHART_COLOR_PRESETS.default };
}

let chartColorSettings = loadChartColorSettings();

function getEffectiveChartColors() {
  return chartColorSettings || CHART_COLOR_PRESETS.default;
}

function applyChartColorSettings(save = true) {
  if (save) {
    localStorage.setItem('tv_chart_colors', JSON.stringify(chartColorSettings));
  }
  const palette = THEMES[state.theme];
  const isCustomOrPreset = chartColorSettings.preset !== 'default';
  const bg = state.theme === 'dark' && isCustomOrPreset ? chartColorSettings.background : palette.background;
  const grid = state.theme === 'dark' && isCustomOrPreset ? chartColorSettings.gridColor : palette.gridColor;

  chart.applyOptions({
    layout: {
      background: { type: ColorType.Solid, color: bg },
      textColor: palette.textColor,
    },
    grid: {
      vertLines: { color: grid },
      horzLines: { color: grid },
    },
  });

  if (mainSeries) {
    if (state.chartType === 'candlestick') {
      mainSeries.applyOptions({
        upColor: chartColorSettings.upColor,
        downColor: chartColorSettings.downColor,
        wickUpColor: chartColorSettings.upColor,
        wickDownColor: chartColorSettings.downColor,
      });
    } else if (state.chartType === 'bar') {
      mainSeries.applyOptions({
        upColor: chartColorSettings.upColor,
        downColor: chartColorSettings.downColor,
      });
    }
  }
}

function applyTheme(themeName) {
  state.theme = themeName;
  localStorage.setItem('tv_theme', themeName);
  document.documentElement.setAttribute('data-theme', themeName);
  const palette = THEMES[themeName];
  chart.applyOptions({
    rightPriceScale: { borderColor: palette.borderColor },
    timeScale: { borderColor: palette.borderColor },
  });
  applyChartColorSettings(false);
  themeBtn?.classList.toggle('is-dark', themeName === 'dark');
  themeBtn.title = themeName === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme';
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
      {
        kind: 'trend-line',
        label: 'Trendline',
        shortcut: '⌥ T',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M7.354 21.354l14-14-.707-.707-14 14z"/><path d="M22.5 7c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM5.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'ray',
        label: 'Ray',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M8.354 20.354l5-5-.707-.707-5 5z"/><path d="M16.354 12.354l8-8-.707-.707-8 8z"/><path d="M14.5 15c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM6.5 23c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'info-line',
        label: 'Info line',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero" clip-rule="evenodd"><path d="M22.4989 4C21.6705 4 20.9989 4.67157 20.9989 5.5C20.9989 5.91456 21.1664 6.28904 21.4387 6.56106C21.7106 6.83282 22.0848 7 22.4989 7C23.3274 7 23.9989 6.32843 23.9989 5.5C23.9989 4.67157 23.3274 4 22.4989 4ZM19.9989 5.5C19.9989 4.11929 21.1182 3 22.4989 3C23.8796 3 24.9989 4.11929 24.9989 5.5C24.9989 6.88071 23.8796 8 22.4989 8C21.9899 8 21.5159 7.8475 21.1209 7.58617L7.58575 21.1214C7.84733 21.5165 8 21.9907 8 22.5C8 23.8807 6.88071 25 5.5 25C4.11929 25 3 23.8807 3 22.5C3 21.1193 4.11929 20 5.5 20C6.00932 20 6.48351 20.1527 6.87864 20.4143L20.4136 6.87929C20.1518 6.48403 19.9989 6.0096 19.9989 5.5ZM5.5 21C4.67157 21 4 21.6716 4 22.5C4 23.3284 4.67157 24 5.5 24C6.32843 24 7 23.3284 7 22.5C7 22.0856 6.83265 21.7113 6.56066 21.4393C6.28867 21.1673 5.91435 21 5.5 21Z"/><path d="M16 19.5C16 18.1193 17.1193 17 18.5 17H23.5C24.8807 17 26 18.1193 26 19.5V22.5C26 23.8807 24.8807 25 23.5 25H18.5C17.1193 25 16 23.8807 16 22.5V19.5ZM18.5 18C17.6716 18 17 18.6716 17 19.5V22.5C17 23.3284 17.6716 24 18.5 24H23.5C24.3284 24 25 23.3284 25 22.5V19.5C25 18.6716 24.3284 18 23.5 18H18.5Z"/></g></svg>',
      },
      {
        kind: 'extended-line',
        label: 'Extended line',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M4.354 25.354l5-5-.707-.707-5 5z"/><path d="M12.354 17.354l5-5-.707-.707-5 5z"/><path d="M20.354 9.354l5-5-.707-.707-5 5z"/><path d="M18.5 12c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM10.5 20c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'trend-angle',
        label: 'Trend angle',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M15.5 22.5c0-2.697-1.073-5.225-2.947-7.089l-.705.709c1.687 1.679 2.652 3.952 2.652 6.38h1z"/><path d="M7.354 21.354l14-14-.707-.707-14 14z"/><path d="M7.5 23h16.5v-1h-16.5z"/><path d="M22.5 7c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM5.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'horizontal-line',
        label: 'Horizontal line',
        shortcut: '⌥ H',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M4 15h8.5v-1h-8.5zM16.5 15h8.5v-1h-8.5z"/><path d="M14.5 16c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'horizontal-ray',
        label: 'Horizontal ray',
        shortcut: '⌥ J',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M8.5 15h16.5v-1h-16.5z"/><path d="M6.5 16c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'vertical-line',
        label: 'Vertical line',
        shortcut: '⌥ V',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M15 12.5v-8.5h-1v8.5zM14 16.5v8.5h1v-8.5z"/><path d="M14.5 16c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'cross-line',
        label: 'Crossline',
        shortcut: '⌥ C',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M4 15h8.5v-1h-8.5zM16.5 15h8.5v-1h-8.5z"/><path d="M15 12v-8.5h-1v8.5zM14 16.5v8.5h1v-8.5z"/><path d="M14.5 16c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
    ],
  },
  {
    title: 'CHANNELS',
    items: [
      {
        kind: 'parallel-channel',
        label: 'Parallel channel',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M8.354 18.354l10-10-.707-.707-10 10zM12.354 25.354l5-5-.707-.707-5 5z"/><path d="M20.354 17.354l5-5-.707-.707-5 5z"/><path d="M19.5 8c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM6.5 21c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM18.5 20c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'regression-trend',
        label: 'Regression trend',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M7.551 17.98l13.284-7.033-.468-.884-13.284 7.033z"/><path d="M6 11.801l16-8.471v4.17h1v-5.83l-18 9.529v5.301h1z"/><path d="M6 24.67v-4.17h-1v5.83l18-9.529v-5.301h-1v4.699z"/><path d="M5.5 20c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM22.5 11c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'flat-top-bottom',
        label: 'Flat top/bottom',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M7.5 23h13v-1h-13z"/><path d="M7.55 13.088l13.29-6.254-.426-.905-13.29 6.254z"/><path d="M5.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM5.5 15c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM22.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM22.5 7c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'disjoint-channel',
        label: 'Disjoint channel',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M20.534 4.664l-13.318 4.701.333.943 13.318-4.701zM20.802 22.371l-13.285-4.689-.333.943 13.285 4.689z"/><path d="M5.5 12c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM22.5 6c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM5.5 19c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM22.5 25c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
    ],
  },
  {
    title: 'PITCHFORKS',
    items: [
      {
        kind: 'pitchfork',
        label: 'Pitchfork',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M7.275 21.432l12.579-12.579-.707-.707-12.579 12.579z"/><path d="M6.69 13.397l7.913 7.913.707-.707-7.913-7.913zM7.149 10.558l7.058-7.058-.707-.707-7.058 7.058z"/><path d="M18.149 21.558l7.058-7.058-.707-.707-7.058 7.058z"/><path d="M5.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM5.5 13c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM16.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'schiff-pitchfork',
        label: 'Schiff pitchfork',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M10.275 20.432l11.579-11.579-.707-.707-11.579 11.579z"/><path d="M8.336 13.043l8.621 8.621.707-.707-8.621-8.621zM9.149 10.558l7.058-7.058-.707-.707-7.058 7.058z"/><path d="M20.149 21.558l7.058-7.058-.707-.707-7.058 7.058z"/><path d="M6.5 23h10v-1h-10z"/><path d="M4.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM7.5 13c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM18.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'modified-schiff-pitchfork',
        label: 'Modified Schiff pitchfork',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M7.854 22.854l14-14-.707-.707-14 14z"/><path d="M8.336 13.043l8.621 8.621.707-.707-8.621-8.621zM9.149 10.558l7.058-7.058-.707-.707-7.058 7.058z"/><path d="M20.149 21.558l7.058-7.058-.707-.707-7.058 7.058z"/><path d="M5.5 23h11v-1h-11z"/><path d="M7.5 13c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM18.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM3.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
      {
        kind: 'inside-pitchfork',
        label: 'Inside pitchfork',
        shortcut: '',
        svg: '<svg viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M6.5 23h12v-1h-12z"/><path d="M21.596 20.715l3.091-9.66-.952-.305-3.091 9.66z"/><path d="M8.413 22.664l1.95-6.094-.952-.305-1.95 6.094z"/><path d="M11.602 12.695l3.085-9.641-.952-.305-3.085 9.641z"/><path d="M11.783 16.167l6.817 5.454.625-.781-6.817-5.454z"/><path d="M15.976 18.652l3.711-11.598-.952-.305-3.711 11.598z"/><path d="M4.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM10.5 16c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5zM20.5 24c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>',
      },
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
      btn.innerHTML = `<span class="lines-item-icon">${item.svg}</span><span class="lines-item-label">${item.label}</span>${item.shortcut ? `<span class="lines-item-shortcut">${item.shortcut}</span>` : ''}`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        linesToolBtn.dataset.tool = item.kind;
        linesToolBtn.innerHTML = `${item.svg}<span class="tool-caret">▸</span>`;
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
  linesPopover.style.top = `${Math.max(8, Math.min(Math.round(rect.top) - 24, window.innerHeight - 540))}px`;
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

function canStartActiveFeed() {
  if (state.feedSource === 'kotak') {
    return Boolean(
      kotakState.marketToken || kotakState.token || kotakState.envToken || kotakState.envConfigured,
    );
  }
  return Boolean(state.auth || state.envConfigured);
}

function switchChartSymbol(nextSymbol, hintLotSize = null) {
  state.symbol = nextSymbol;
  fyersSymbolEl.value = nextSymbol;
  updateSymbolPillLabel(nextSymbol);
  renderWatchlistPanel();
  void syncLotSizeForSymbol(nextSymbol, hintLotSize);
  if (canStartActiveFeed()) {
    startFyersConnection({
      auth: state.auth,
      symbol: nextSymbol,
    });
  } else {
    resetChartSeries();
    applyChartColorSettings(false);
  }
}

let toastsExpanded = false;
const toastItems = [];

const toastControlsEl = document.createElement('div');
toastControlsEl.className = 'toast-controls hidden';
toastControlsEl.innerHTML = `
  <button type="button" class="toast-ctrl-pill" id="toast-toggle-btn">
    <span id="toast-toggle-label">Show more</span>
    <span id="toast-count-badge" class="toast-count-badge">0</span>
  </button>
  <button type="button" class="toast-ctrl-pill toast-clear-btn" id="toast-clear-btn" title="Clear all notifications">✕</button>
`;
const toastListEl = document.createElement('div');
toastListEl.className = 'toast-list collapsed';
toastContainer.appendChild(toastControlsEl);
toastContainer.appendChild(toastListEl);

const toastToggleBtn = toastControlsEl.querySelector('#toast-toggle-btn');
const toastToggleLabel = toastControlsEl.querySelector('#toast-toggle-label');
const toastCountBadge = toastControlsEl.querySelector('#toast-count-badge');
const toastClearBtn = toastControlsEl.querySelector('#toast-clear-btn');

function syncToastControls() {
  const count = toastItems.length;
  if (count <= 1) {
    toastsExpanded = false;
    toastControlsEl.classList.add('hidden');
  } else {
    toastControlsEl.classList.remove('hidden');
    toastCountBadge.textContent = String(count);
    toastToggleLabel.textContent = toastsExpanded ? 'Show less' : 'Show more';
  }
  toastListEl.classList.toggle('collapsed', !toastsExpanded && count > 1);
}

toastToggleBtn.addEventListener('click', () => {
  toastsExpanded = !toastsExpanded;
  syncToastControls();
});

toastClearBtn.addEventListener('click', () => {
  toastItems.length = 0;
  toastListEl.innerHTML = '';
  toastsExpanded = false;
  syncToastControls();
});

function toastIconSvg(type) {
  if (type === 'success') {
    return '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm-1.2 14.2-3.5-3.5 1.4-1.4 2.1 2.1 4.9-4.9 1.4 1.4Z"/></svg>';
  }
  if (type === 'cancelled') {
    return '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm4.3 12.9-1.4 1.4L12 13.4l-2.9 2.9-1.4-1.4 2.9-2.9-2.9-2.9 1.4-1.4 2.9 2.9 2.9-2.9 1.4 1.4-2.9 2.9Z"/></svg>';
  }
  if (type === 'sell' || type === 'error') {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>';
}

function showToast({ title, symbol = '', side = '', sideLabel = '', priceText = '', message = '', type = 'info', duration = 6000 }) {
  const toast = document.createElement('div');
  toast.className = `tv-toast ${type}`;

  const metaParts = [];
  if (symbol) metaParts.push(`<span class="tv-toast-sym">${symbol}</span>`);
  if (sideLabel) metaParts.push(`<span class="tv-toast-side ${side}">${sideLabel}</span>`);
  if (priceText) metaParts.push(`<span>${priceText}</span>`);
  if (!symbol && !sideLabel && message) metaParts.push(`<span>${message}</span>`);

  toast.innerHTML = `
    <div class="tv-toast-aside">${toastIconSvg(type)}</div>
    <div class="tv-toast-main">
      <div class="tv-toast-top">
        <div class="tv-toast-title">${title}</div>
        <button type="button" class="tv-toast-close" aria-label="Dismiss">✕</button>
      </div>
      ${metaParts.length ? `<div class="tv-toast-meta">${metaParts.join('')}</div>` : ''}
    </div>
  `;

  const remove = () => {
    const idx = toastItems.indexOf(toast);
    if (idx === -1) return;
    toast.classList.add('leaving');
    setTimeout(() => {
      const curIdx = toastItems.indexOf(toast);
      if (curIdx !== -1) toastItems.splice(curIdx, 1);
      toast.remove();
      syncToastControls();
    }, 180);
  };

  toast.querySelector('.tv-toast-close').addEventListener('click', remove);
  toastItems.unshift(toast);
  toastListEl.prepend(toast);

  while (toastItems.length > 12) {
    const oldest = toastItems.pop();
    oldest?.remove();
  }
  syncToastControls();

  if (duration > 0) {
    setTimeout(() => {
      if (!toastsExpanded) remove();
    }, duration);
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
}) {
  const lot = Math.max(1, state.lotSize || 1);
  let qty = Math.max(lot, Number(orderQtyEl.value) || lot);
  if (qty % lot !== 0) {
    qty = Math.ceil(qty / lot) * lot;
    orderQtyEl.value = String(qty);
  }
  const tradingSymbol = getKotakTradingSymbol();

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
    });
    appendKotakActivity(`Order placed: ${JSON.stringify(res).slice(0, 120)}`);
    showToast({
      title: `${orderType === 'SL' ? 'Stop Loss' : orderType === 'MKT' ? 'Market' : 'Limit'} order placed on`,
      symbol: state.symbol,
      side: transactionType === 'B' ? 'buy' : 'sell',
      sideLabel: `${transactionType === 'B' ? 'Buy' : 'Sell'} ${qty}`,
      priceText: price > 0 ? `at ${price.toFixed(2)}` : 'at Market',
      type: transactionType === 'B' ? 'buy' : 'sell',
    });
    void refreshKotakData();
  } catch (err) {
    appendKotakActivity(`Order failed: ${err.message}`);
    showToast({ title: 'Order Rejected', message: err.message, type: 'error', duration: 5000 });
    return null;
  }
}

let autoLsOrderInFlight = false;
const autoLsPlacedKeys = new Set();

function pickActiveLiquiditySwingTarget() {
  if (!state.bars || state.bars.length === 0) return null;
  const lastClose = state.bars[state.bars.length - 1].close;
  if (!Number.isFinite(lastClose)) return null;

  const swings =
    state.showLiquiditySwings && liquiditySwingsPrimitive.swings
      ? liquiditySwingsPrimitive.swings
      : computeLiquiditySwings(state.bars, lsConfig);

  const filterVal = Number(lsConfig.filterValue) || 0;
  const visibleHighs = (swings.highs || []).filter((sw) => {
    const metric = lsConfig.filterOptions === 'Volume' ? sw.vol : sw.count;
    return metric > filterVal;
  });
  if (!visibleHighs.length) return null;

  // Only the latest Swing High is eligible (never fall back to older unbroken swings)
  const latestHigh = visibleHighs[visibleHighs.length - 1];
  if (latestHigh.crossed || latestHigh.top <= lastClose) return null;

  // If any candle after the swing pivot crossed the line, it is invalid
  const lsLen = Math.max(2, Number(lsConfig.length) || 14);
  for (let i = latestHigh.x1Idx + lsLen; i < state.bars.length; i += 1) {
    if (state.bars[i].high > latestHigh.top || state.bars[i].close > latestHigh.top) {
      return null;
    }
  }

  return {
    sw: latestHigh,
    transactionType: 'B',
    triggerPrice: Number(latestHigh.top.toFixed(2)),
    price: Number((latestHigh.top + 0.6).toFixed(2)),
  };
}

async function maybePlaceAutoLiquiditySwingOrder(notifyIfSkipped = false) {
  if (!state.autoLiquiditySwingOrder || autoLsOrderInFlight) return;

  const hasOpenOrder = kotakState.orders.some((ord) => {
    if (!isSameChartSymbol(ord)) return false;
    const status = String(ord.ordSt || ord.stat || '').toLowerCase();
    return isOpenOrderStatus(status);
  });
  if (hasOpenOrder) {
    if (notifyIfSkipped) {
      showToast({
        title: 'Auto Order Skipped',
        message: 'An open order already exists on this symbol.',
        type: 'info',
        duration: 3500,
      });
    }
    return;
  }

  const hasOpenPosition = kotakState.positions.some(
    (pos) => isSameChartSymbol(pos) && normalizePositionQty(pos) !== 0,
  );
  if (hasOpenPosition) {
    if (notifyIfSkipped) {
      showToast({
        title: 'Auto Order Skipped',
        message: 'An open position already exists on this symbol.',
        type: 'info',
        duration: 3500,
      });
    }
    return;
  }

  const target = pickActiveLiquiditySwingTarget();
  if (!target) {
    if (notifyIfSkipped) {
      showToast({
        title: 'Auto Order Waiting',
        message: 'No active uncrossed Liquidity Swing High level found above price.',
        type: 'info',
        duration: 3500,
      });
    }
    return;
  }

  const levelKey = `${getKotakTradingSymbol()}|${target.sw.kind}|${target.sw.x1Time}|${target.triggerPrice.toFixed(2)}`;
  if (autoLsPlacedKeys.has(levelKey)) {
    if (notifyIfSkipped) {
      showToast({
        title: 'Auto Order Skipped',
        message: `Order already placed for Liquidity Swing @ ${target.triggerPrice.toFixed(2)}.`,
        type: 'info',
        duration: 3500,
      });
    }
    return;
  }

  autoLsOrderInFlight = true;
  autoLsPlacedKeys.add(levelKey);
  try {
    await submitChartOrder({
      transactionType: target.transactionType,
      orderType: 'SL',
      price: target.price,
      triggerPrice: target.triggerPrice,
    });
  } finally {
    autoLsOrderInFlight = false;
  }
}

if (autoLsOrderBtn) {
  autoLsOrderBtn.addEventListener('click', () => {
    state.autoLiquiditySwingOrder = !state.autoLiquiditySwingOrder;
    autoLsOrderBtn.classList.toggle('live-active', state.autoLiquiditySwingOrder);
    if (state.autoLiquiditySwingOrder) {
      void maybePlaceAutoLiquiditySwingOrder(true);
    } else {
      showToast({
        title: 'Auto Liquidity Swing Disabled',
        message: 'Automatic order placement paused.',
        type: 'info',
        duration: 2500,
      });
    }
  });
}

const TV_PLUS_MENU_ICONS = {
  alert: `<svg class="plus-menu-icon" viewBox="0 0 28 28" width="28" height="28"><path fill="currentColor" d="m19.54 4.5 3.96 4.32-.74.68-3.96-4.32.74-.68ZM7.46 4.5 3.5 8.82l.74.68L8.2 5.18l-.74-.68ZM19.74 10.33A7.5 7.5 0 0 1 21 14.5v.5h1v-.5a8.5 8.5 0 1 0-8.5 8.5h.5v-1h-.5a7.5 7.5 0 1 1 6.24-11.67Z"/><path fill="currentColor" d="M13 9v5h-3v1h4V9h-1ZM19 20v-4h1v4h4v1h-4v4h-1v-4h-4v-1h4Z"/></svg>`,
  chevronDown: `<svg class="plus-menu-icon" viewBox="0 0 28 28" width="28" height="28" fill="none"><path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="M19.9792 12.2892C19.7396 12.0142 19.3241 11.9812 19.044 12.2149L14.3924 16.098L14.072 16.3655L13.7516 16.098L9.10009 12.2149C8.82008 11.9812 8.40456 12.0142 8.16495 12.2892C7.92467 12.565 7.94981 12.9825 8.22144 13.2275L14.0721 18.504L19.9227 13.2275C20.1943 12.9825 20.2195 12.565 19.9792 12.2892ZM18.4032 11.4472C19.1009 10.8648 20.1362 10.9471 20.7332 11.6323C21.3318 12.3195 21.2692 13.3597 20.5924 13.9701L14.407 19.5486L14.0721 19.8506L13.7373 19.5486L7.55171 13.9701C6.87492 13.3597 6.81229 12.3195 7.41096 11.6323C8.00796 10.9471 9.04326 10.8648 9.74094 11.4473L14.072 15.0628L18.4032 11.4472Z"/></svg>`,
  chevronUp: `<svg class="plus-menu-icon" viewBox="0 0 28 28" width="28" height="28" fill="none"><path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="M19.9792 16.6205C19.7396 16.8955 19.3241 16.9285 19.044 16.6948L14.3924 12.8117L14.072 12.5442L13.7516 12.8117L9.10009 16.6947C8.82008 16.9285 8.40456 16.8955 8.16495 16.6205C7.92467 16.3447 7.94981 15.9272 8.22144 15.6822L14.0721 10.4057L19.9227 15.6822C20.1943 15.9272 20.2195 16.3447 19.9792 16.6205ZM18.4032 17.4624C19.1009 18.0448 20.1362 17.9626 20.7332 17.2774C21.3318 16.5902 21.2692 15.55 20.5924 14.9396L14.407 9.36109L14.0721 9.05908L13.7373 9.36109L7.55171 14.9396C6.87492 15.55 6.81229 16.5902 7.41096 17.2774C8.00796 17.9626 9.04326 18.0448 9.74094 17.4624L14.072 13.8468L18.4032 17.4624Z"/></svg>`,
  addOrder: `<svg class="plus-menu-icon" viewBox="0 0 28 28" width="28" height="28"><path fill="currentColor" d="M22 6H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h10v1H6a2 2 0 0 1-2-2V7c0-1.1.9-2 2-2h16a2 2 0 0 1 2 2v8h-1V7a1 1 0 0 0-1-1m-6 6.77-3.41-2.48-.6.81 4 2.9 4-2.9-.58-.8zm-4 2.47L8.59 17.7l-.6-.8L12 14 16 16.9l-.59.81zM21 17v3h-3v1h3v3h1v-3h3v-1h-3v-3z"/></svg>`,
  horizontalLine: `<svg class="plus-menu-icon" viewBox="0 0 28 28" width="28" height="28"><g fill="currentColor" fill-rule="nonzero"><path d="M4 15h8.5v-1h-8.5zM16.5 15h8.5v-1h-8.5z"/><path d="M14.5 16c.828 0 1.5-.672 1.5-1.5s-.672-1.5-1.5-1.5-1.5.672-1.5 1.5.672 1.5 1.5 1.5zm0 1c-1.381 0-2.5-1.119-2.5-2.5s1.119-2.5 2.5-2.5 2.5 1.119 2.5 2.5-1.119 2.5-2.5 2.5z"/></g></svg>`,
};

function openPlusMenu(price, btnRect) {
  if (!Number.isFinite(price)) return;
  menuOpenPrice = price;
  const priceStr = price.toFixed(2);
  const sym = state.symbol;
  const lastClose = state.bars.length > 0 ? state.bars[state.bars.length - 1].close : price;
  const isAbove = price >= lastClose;

  const items = [
    {
      icon: TV_PLUS_MENU_ICONS.alert,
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
          icon: TV_PLUS_MENU_ICONS.chevronDown,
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
          icon: TV_PLUS_MENU_ICONS.chevronUp,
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
          icon: TV_PLUS_MENU_ICONS.chevronUp,
          label: `Buy 1 ${sym} @ ${priceStr} stop`,
          shortcut: '',
          action: () =>
            void submitChartOrder({
              transactionType: 'B',
              orderType: 'SL',
              price: Number((price + 0.6).toFixed(2)),
              triggerPrice: price,
            }),
        }
      : {
          icon: TV_PLUS_MENU_ICONS.chevronDown,
          label: `Sell 1 ${sym} @ ${priceStr} stop`,
          shortcut: '',
          action: () =>
            void submitChartOrder({
              transactionType: 'S',
              orderType: 'SL',
              price: Number(Math.max(0.05, price - 0.6).toFixed(2)),
              triggerPrice: price,
            }),
        },
    {
      icon: TV_PLUS_MENU_ICONS.addOrder,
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
      icon: TV_PLUS_MENU_ICONS.horizontalLine,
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
  if (!orderSizePopover.classList.contains('hidden') && !justOpenedOsp) {
    if (!orderSizePopover.contains(e.target) && !orderQtyEl.contains(e.target)) {
      closeOrderSizePopover();
    }
  }
});

const TF_GROUPS = [
  { title: 'SECONDS', items: ['5s', '10s', '15s', '30s', '45s'] },
  { title: 'MINUTES', items: ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m'] },
  { title: 'HOURS', items: ['1H', '2H', '3H', '4H'] },
  { title: 'DAYS', items: ['1D', '1W', '1M'] },
];
const TF_FAVORITES = new Set(['1m', '3m', '5m', '15m']);

function selectTimeframe(tf) {
  state.timeframe = tf;
  updateBarCountdown();
  document.querySelectorAll('#timeframe-group .seg-btn').forEach((el) => {
    el.classList.toggle('active', el.dataset.tf === tf);
  });
  renderTfPopover(tfSearchInput.value);
  if (canStartActiveFeed()) {
    startFyersConnection({
      auth: state.auth,
      symbol: state.symbol,
    });
  } else {
    resetChartSeries();
    applyChartColorSettings(false);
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
        star.innerHTML =
          '<svg viewBox="0 0 18 18" width="12" height="12" fill="none"><path fill="currentColor" d="M9 1l2.35 4.76 5.26.77-3.8 3.7.9 5.24L9 13l-4.7 2.47.9-5.23-3.8-3.71 5.25-.77L9 1z"/></svg>';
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
  const isHidden = tfPopover.classList.toggle('hidden');
  tfDropdownBtn.classList.toggle('active', !isHidden);
  if (!isHidden) {
    const rect = tfDropdownBtn.getBoundingClientRect();
    tfPopover.style.position = 'fixed';
    tfPopover.style.top = `${rect.bottom + 6}px`;
    tfPopover.style.left = `${rect.left}px`;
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

let indActiveCat = 'technicals';
let indFavs = new Set(JSON.parse(localStorage.getItem('tv_fav_indicators') || '["sma","volume"]'));

const INDICATORS_CATALOG = [
  {
    id: 'volume',
    name: 'Volume',
    isActive: () => state.showVolume,
    toggle: () => {
      state.showVolume = !state.showVolume;
      volumeSeries.applyOptions({ visible: state.showVolume });
      renderActiveIndicatorsStrip();
    },
  },
  {
    id: 'sma',
    name: 'Simple Moving Average (SMA 20)',
    isActive: () => state.showSma,
    toggle: () => {
      state.showSma = !state.showSma;
      smaSeries.applyOptions({ visible: state.showSma });
      renderActiveIndicatorsStrip();
    },
  },
  {
    id: 'ema',
    name: 'Exponential Moving Average (EMA 50)',
    isActive: () => state.showEma,
    toggle: () => {
      state.showEma = !state.showEma;
      emaSeries.applyOptions({ visible: state.showEma });
      renderActiveIndicatorsStrip();
    },
  },
  {
    id: 'bb',
    name: 'Bollinger Bands (20, 2)',
    isActive: () => state.showBb,
    toggle: () => {
      state.showBb = !state.showBb;
      bbUpperSeries.applyOptions({ visible: state.showBb });
      bbBasisSeries.applyOptions({ visible: state.showBb });
      bbLowerSeries.applyOptions({ visible: state.showBb });
      renderActiveIndicatorsStrip();
    },
  },
  {
    id: 'vwap',
    name: 'Volume Weighted Average Price (VWAP)',
    isActive: () => state.showVwap,
    toggle: () => {
      state.showVwap = !state.showVwap;
      vwapSeries.applyOptions({ visible: state.showVwap });
      renderActiveIndicatorsStrip();
    },
  },
  {
    id: 'liquidity-swings',
    name: 'Liquidity Swings [LuxAlgo]',
    hasSettings: true,
    onSettings: () => openLsConfigModal(),
    isActive: () => state.showLiquiditySwings,
    toggle: () => {
      state.showLiquiditySwings = !state.showLiquiditySwings;
      liquiditySwingsPrimitive.setVisible(state.showLiquiditySwings);
      renderActiveIndicatorsStrip();
    },
  },
  {
    id: 'smart-money-concepts',
    name: 'Smart Money Concepts [LuxAlgo]',
    hasSettings: true,
    onSettings: () => openSmcConfigModal(),
    isActive: () => state.showSmartMoneyConcepts,
    toggle: () => {
      state.showSmartMoneyConcepts = !state.showSmartMoneyConcepts;
      smartMoneyConceptsPrimitive.setVisible(state.showSmartMoneyConcepts);
      renderActiveIndicatorsStrip();
    },
  },
  {
    id: 'bullish-pin-bar',
    name: 'Small Bullish Pin Bar Detector',
    hasSettings: true,
    onSettings: () => openBpbConfigModal(),
    isActive: () => state.showBullishPinBar,
    toggle: () => {
      state.showBullishPinBar = !state.showBullishPinBar;
      bullishPinBarPrimitive.setVisible(state.showBullishPinBar);
      renderActiveIndicatorsStrip();
    },
  },
];

function openLsConfigModal() {
  lsLengthEl.value = String(lsConfig.length);
  lsAreaEl.value = lsConfig.area;
  lsFilterByEl.value = lsConfig.filterOptions;
  lsFilterValEl.value = String(lsConfig.filterValue);
  lsShowTopEl.checked = Boolean(lsConfig.showTop);
  lsTopCssEl.value = lsConfig.topCss;
  lsShowBtmEl.checked = Boolean(lsConfig.showBtm);
  lsBtmCssEl.value = lsConfig.btmCss;
  lsLabelSizeEl.value = lsConfig.labelSize;
  lsConfigModal.classList.remove('hidden');
}

let indicatorsLegendCollapsed = true;

function getIndicatorLegendParts(ind) {
  if (ind.id === 'liquidity-swings') {
    const tf = lsConfig.intrabarTf || '1';
    return {
      title: 'Liquidity Swings [LuxAlgo]',
      params: `${lsConfig.length} ${lsConfig.area} ${tf} ${lsConfig.filterOptions} ${lsConfig.filterValue} ${lsConfig.labelSize}`,
    };
  }
  if (ind.id === 'smart-money-concepts') {
    return {
      title: 'LuxAlgo - Smart Money Concepts',
      params: `${smcConfig.mode} ${smcConfig.style} ${smcConfig.showInternalBull} ${smcConfig.showInternalBear} ${smcConfig.internalStructureSize} ${smcConfig.showSwingBull} ${smcConfig.showSwingBear} ${smcConfig.swingStructureSize} ${smcConfig.swingsLength} ${smcConfig.internalOrderBlocksSize} ${smcConfig.swingOrderBlocksSize} ${smcConfig.orderBlockFilter} ${smcConfig.orderBlockMitigation} ${smcConfig.equalHighsLowsLength} ${smcConfig.equalHighsLowsThreshold} ${smcConfig.equalHighsLowsSize} ${smcConfig.fairValueGapsExtend}`,
    };
  }
  if (ind.id === 'bullish-pin-bar') {
    return {
      title: 'Small Bullish Pin Bar Detector',
      params: `${bpbConfig.atrLength} ${bpbConfig.maxCandleATR} ${bpbConfig.maxBodyPercent} ${bpbConfig.minWickPercent} ${bpbConfig.maxOppositeWick}`,
    };
  }
  if (ind.id === 'sma') return { title: 'SMA', params: '20 close 0' };
  if (ind.id === 'ema') return { title: 'EMA', params: '50 close 0' };
  if (ind.id === 'bb') return { title: 'BB', params: '20 2' };
  if (ind.id === 'vwap') return { title: 'VWAP', params: 'Session' };
  if (ind.id === 'volume') return { title: 'Vol', params: '' };
  return { title: ind.name, params: '' };
}

function renderActiveIndicatorsStrip() {
  activeIndicatorsStrip.innerHTML = '';
  const activeInds = INDICATORS_CATALOG.filter((ind) => ind.isActive());
  if (!activeInds.length) return;

  const list = document.createElement('div');
  list.className = 'ind-legend-list' + (indicatorsLegendCollapsed ? ' hidden' : '');

  for (const ind of activeInds) {
    const row = document.createElement('div');
    row.className = 'ind-legend-row';
    const { title, params } = getIndicatorLegendParts(ind);
    row.innerHTML = `
      <span class="ind-legend-title">${title}</span>
      ${params ? `<span class="ind-legend-params">${params}</span>` : ''}
      <span class="ind-legend-actions">
        ${ind.hasSettings ? '<button type="button" class="ind-legend-btn gear" title="Settings"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="2.3"/><path d="M8 1.8v1.6M8 12.6v1.6M2.8 4.9l1.4.8M11.8 10.3l1.4.8M13.2 4.9l-1.4.8M4.2 10.3l-1.4.8"/></svg></button>' : ''}
        <button type="button" class="ind-legend-btn remove" title="Remove"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>
      </span>
    `;
    const gear = row.querySelector('.gear');
    if (gear) {
      gear.addEventListener('click', (e) => {
        e.stopPropagation();
        ind.onSettings();
      });
    }
    if (ind.hasSettings) {
      row.addEventListener('dblclick', () => ind.onSettings());
    }
    row.querySelector('.remove').addEventListener('click', (e) => {
      e.stopPropagation();
      ind.toggle();
      renderIndicatorsList();
    });
    list.appendChild(row);
  }
  activeIndicatorsStrip.appendChild(list);

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'ind-legend-toggle';
  toggleBtn.title = indicatorsLegendCollapsed
    ? `Show indicators (${activeInds.length})`
    : 'Hide indicators';
  toggleBtn.innerHTML = indicatorsLegendCollapsed
    ? '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4.5 6.5L8 10l3.5-3.5"/></svg>'
    : '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4.5 9.5L8 6l3.5 3.5"/></svg>';
  toggleBtn.addEventListener('click', () => {
    indicatorsLegendCollapsed = !indicatorsLegendCollapsed;
    renderActiveIndicatorsStrip();
  });
  activeIndicatorsStrip.appendChild(toggleBtn);
}

lsCloseBtn.addEventListener('click', () => lsConfigModal.classList.add('hidden'));
lsCancelBtn.addEventListener('click', () => lsConfigModal.classList.add('hidden'));

document.querySelectorAll('[data-ls-tab]').forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.lsTab;
    document.querySelectorAll('[data-ls-tab]').forEach((t) => {
      t.classList.toggle('active', t === tab);
    });
    document.getElementById('ls-pane-inputs').classList.toggle('hidden', target !== 'inputs');
    document.getElementById('ls-pane-style').classList.toggle('hidden', target !== 'style');
    document.getElementById('ls-pane-visibility').classList.toggle('hidden', target !== 'visibility');
  });
});
lsConfigModal.addEventListener('click', (e) => {
  if (e.target === lsConfigModal) lsConfigModal.classList.add('hidden');
});

lsResetBtn.addEventListener('click', () => {
  lsConfig = { ...DEFAULT_LS_CONFIG };
  localStorage.setItem('tv_ls_config', JSON.stringify(lsConfig));
  liquiditySwingsPrimitive.setConfig(lsConfig);
  openLsConfigModal();
  renderActiveIndicatorsStrip();
});

lsConfigForm.addEventListener('submit', (e) => {
  e.preventDefault();
  lsConfig = {
    length: Math.max(2, Number(lsLengthEl.value) || 14),
    area: lsAreaEl.value,
    filterOptions: lsFilterByEl.value,
    filterValue: Math.max(0, Number(lsFilterValEl.value) || 0),
    showTop: lsShowTopEl.checked,
    topCss: lsTopCssEl.value,
    showBtm: lsShowBtmEl.checked,
    btmCss: lsBtmCssEl.value,
    labelSize: lsLabelSizeEl.value,
  };
  localStorage.setItem('tv_ls_config', JSON.stringify(lsConfig));
  if (!state.showLiquiditySwings) {
    state.showLiquiditySwings = true;
    liquiditySwingsPrimitive.setVisible(true);
  }
  liquiditySwingsPrimitive.setConfig(lsConfig);
  lsConfigModal.classList.add('hidden');
  renderIndicatorsList();
  renderActiveIndicatorsStrip();
});

renderActiveIndicatorsStrip();

const smcConfigModal = document.getElementById('smc-config-modal');
const smcConfigForm = document.getElementById('smc-config-form');
const smcCloseBtn = document.getElementById('smc-close-btn');
const smcCancelBtn = document.getElementById('smc-cancel-btn');
const smcResetBtn = document.getElementById('smc-reset-btn');

function openSmcConfigModal() {
  document.getElementById('smc-mode').value = smcConfig.mode;
  document.getElementById('smc-style').value = smcConfig.style;
  document.getElementById('smc-show-trend').checked = Boolean(smcConfig.showTrend);

  document.getElementById('smc-show-internals').checked = Boolean(smcConfig.showInternals);
  document.getElementById('smc-internal-bull').value = smcConfig.showInternalBull;
  document.getElementById('smc-internal-bull-color').value = smcConfig.internalBullColor;
  document.getElementById('smc-internal-bear').value = smcConfig.showInternalBear;
  document.getElementById('smc-internal-bear-color').value = smcConfig.internalBearColor;
  document.getElementById('smc-internal-confluence').checked = Boolean(smcConfig.internalFilterConfluence);
  document.getElementById('smc-internal-size').value = smcConfig.internalStructureSize;

  document.getElementById('smc-show-structure').checked = Boolean(smcConfig.showStructure);
  document.getElementById('smc-swing-bull').value = smcConfig.showSwingBull;
  document.getElementById('smc-swing-bull-color').value = smcConfig.swingBullColor;
  document.getElementById('smc-swing-bear').value = smcConfig.showSwingBear;
  document.getElementById('smc-swing-bear-color').value = smcConfig.swingBearColor;
  document.getElementById('smc-swing-size').value = smcConfig.swingStructureSize;
  document.getElementById('smc-show-swings').checked = Boolean(smcConfig.showSwings);
  document.getElementById('smc-swings-length').value = String(smcConfig.swingsLength);
  document.getElementById('smc-show-hl-swings').checked = Boolean(smcConfig.showHighLowSwings);

  document.getElementById('smc-show-iob').checked = Boolean(smcConfig.showInternalOrderBlocks);
  document.getElementById('smc-iob-size').value = String(smcConfig.internalOrderBlocksSize);
  document.getElementById('smc-show-ob').checked = Boolean(smcConfig.showSwingOrderBlocks);
  document.getElementById('smc-ob-size').value = String(smcConfig.swingOrderBlocksSize);
  document.getElementById('smc-ob-filter').value = smcConfig.orderBlockFilter;
  document.getElementById('smc-ob-mitigation').value = smcConfig.orderBlockMitigation;
  document.getElementById('smc-iob-bull-color').value = smcConfig.internalBullishOrderBlockColor;
  document.getElementById('smc-iob-bear-color').value = smcConfig.internalBearishOrderBlockColor;
  document.getElementById('smc-ob-bull-color').value = smcConfig.swingBullishOrderBlockColor;
  document.getElementById('smc-ob-bear-color').value = smcConfig.swingBearishOrderBlockColor;

  document.getElementById('smc-show-eq').checked = Boolean(smcConfig.showEqualHighsLows);
  document.getElementById('smc-eq-length').value = String(smcConfig.equalHighsLowsLength);
  document.getElementById('smc-eq-threshold').value = String(smcConfig.equalHighsLowsThreshold);
  document.getElementById('smc-eq-size').value = smcConfig.equalHighsLowsSize;

  document.getElementById('smc-show-fvg').checked = Boolean(smcConfig.showFairValueGaps);
  document.getElementById('smc-fvg-threshold').checked = Boolean(smcConfig.fairValueGapsThreshold);
  document.getElementById('smc-fvg-bull-color').value = smcConfig.fairValueGapsBullColor;
  document.getElementById('smc-fvg-bear-color').value = smcConfig.fairValueGapsBearColor;
  document.getElementById('smc-fvg-extend').value = String(smcConfig.fairValueGapsExtend);

  document.getElementById('smc-show-daily').checked = Boolean(smcConfig.showDailyLevels);
  document.getElementById('smc-daily-style').value = smcConfig.dailyLevelsStyle;
  document.getElementById('smc-daily-color').value = smcConfig.dailyLevelsColor;
  document.getElementById('smc-show-weekly').checked = Boolean(smcConfig.showWeeklyLevels);
  document.getElementById('smc-weekly-style').value = smcConfig.weeklyLevelsStyle;
  document.getElementById('smc-weekly-color').value = smcConfig.weeklyLevelsColor;
  document.getElementById('smc-show-monthly').checked = Boolean(smcConfig.showMonthlyLevels);
  document.getElementById('smc-monthly-style').value = smcConfig.monthlyLevelsStyle;
  document.getElementById('smc-monthly-color').value = smcConfig.monthlyLevelsColor;

  document.getElementById('smc-show-zones').checked = Boolean(smcConfig.showPremiumDiscountZones);
  document.getElementById('smc-premium-color').value = smcConfig.premiumZoneColor;
  document.getElementById('smc-eq-zone-color').value = smcConfig.equilibriumZoneColor;
  document.getElementById('smc-discount-color').value = smcConfig.discountZoneColor;

  smcConfigModal.classList.remove('hidden');
}

smcCloseBtn.addEventListener('click', () => smcConfigModal.classList.add('hidden'));
smcCancelBtn.addEventListener('click', () => smcConfigModal.classList.add('hidden'));

document.querySelectorAll('[data-smc-tab]').forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.smcTab;
    document.querySelectorAll('[data-smc-tab]').forEach((t) => t.classList.toggle('active', t === tab));
    document.getElementById('smc-pane-inputs').classList.toggle('hidden', target !== 'inputs');
    document.getElementById('smc-pane-style').classList.toggle('hidden', target !== 'style');
    document.getElementById('smc-pane-visibility').classList.toggle('hidden', target !== 'visibility');
  });
});

smcConfigModal.addEventListener('click', (e) => {
  if (e.target === smcConfigModal) smcConfigModal.classList.add('hidden');
});

smcResetBtn.addEventListener('click', () => {
  smcConfig = { ...DEFAULT_SMC_CONFIG };
  localStorage.setItem('tv_smc_config', JSON.stringify(smcConfig));
  smartMoneyConceptsPrimitive.setConfig(smcConfig);
  openSmcConfigModal();
  renderActiveIndicatorsStrip();
});

smcConfigForm.addEventListener('submit', (e) => {
  e.preventDefault();
  smcConfig = {
    mode: document.getElementById('smc-mode').value,
    style: document.getElementById('smc-style').value,
    showTrend: document.getElementById('smc-show-trend').checked,

    showInternals: document.getElementById('smc-show-internals').checked,
    showInternalBull: document.getElementById('smc-internal-bull').value,
    internalBullColor: document.getElementById('smc-internal-bull-color').value,
    showInternalBear: document.getElementById('smc-internal-bear').value,
    internalBearColor: document.getElementById('smc-internal-bear-color').value,
    internalFilterConfluence: document.getElementById('smc-internal-confluence').checked,
    internalStructureSize: document.getElementById('smc-internal-size').value,

    showStructure: document.getElementById('smc-show-structure').checked,
    showSwingBull: document.getElementById('smc-swing-bull').value,
    swingBullColor: document.getElementById('smc-swing-bull-color').value,
    showSwingBear: document.getElementById('smc-swing-bear').value,
    swingBearColor: document.getElementById('smc-swing-bear-color').value,
    swingStructureSize: document.getElementById('smc-swing-size').value,
    showSwings: document.getElementById('smc-show-swings').checked,
    swingsLength: Math.max(10, Number(document.getElementById('smc-swings-length').value) || 50),
    showHighLowSwings: document.getElementById('smc-show-hl-swings').checked,

    showInternalOrderBlocks: document.getElementById('smc-show-iob').checked,
    internalOrderBlocksSize: Math.min(20, Math.max(1, Number(document.getElementById('smc-iob-size').value) || 5)),
    showSwingOrderBlocks: document.getElementById('smc-show-ob').checked,
    swingOrderBlocksSize: Math.min(20, Math.max(1, Number(document.getElementById('smc-ob-size').value) || 5)),
    orderBlockFilter: document.getElementById('smc-ob-filter').value,
    orderBlockMitigation: document.getElementById('smc-ob-mitigation').value,
    internalBullishOrderBlockColor: document.getElementById('smc-iob-bull-color').value,
    internalBearishOrderBlockColor: document.getElementById('smc-iob-bear-color').value,
    swingBullishOrderBlockColor: document.getElementById('smc-ob-bull-color').value,
    swingBearishOrderBlockColor: document.getElementById('smc-ob-bear-color').value,

    showEqualHighsLows: document.getElementById('smc-show-eq').checked,
    equalHighsLowsLength: Math.max(1, Number(document.getElementById('smc-eq-length').value) || 3),
    equalHighsLowsThreshold: Math.min(0.5, Math.max(0, Number(document.getElementById('smc-eq-threshold').value) || 0.1)),
    equalHighsLowsSize: document.getElementById('smc-eq-size').value,

    showFairValueGaps: document.getElementById('smc-show-fvg').checked,
    fairValueGapsThreshold: document.getElementById('smc-fvg-threshold').checked,
    fairValueGapsBullColor: document.getElementById('smc-fvg-bull-color').value,
    fairValueGapsBearColor: document.getElementById('smc-fvg-bear-color').value,
    fairValueGapsExtend: Math.max(0, Number(document.getElementById('smc-fvg-extend').value) || 0),

    showDailyLevels: document.getElementById('smc-show-daily').checked,
    dailyLevelsStyle: document.getElementById('smc-daily-style').value,
    dailyLevelsColor: document.getElementById('smc-daily-color').value,
    showWeeklyLevels: document.getElementById('smc-show-weekly').checked,
    weeklyLevelsStyle: document.getElementById('smc-weekly-style').value,
    weeklyLevelsColor: document.getElementById('smc-weekly-color').value,
    showMonthlyLevels: document.getElementById('smc-show-monthly').checked,
    monthlyLevelsStyle: document.getElementById('smc-monthly-style').value,
    monthlyLevelsColor: document.getElementById('smc-monthly-color').value,

    showPremiumDiscountZones: document.getElementById('smc-show-zones').checked,
    premiumZoneColor: document.getElementById('smc-premium-color').value,
    equilibriumZoneColor: document.getElementById('smc-eq-zone-color').value,
    discountZoneColor: document.getElementById('smc-discount-color').value,
  };
  localStorage.setItem('tv_smc_config', JSON.stringify(smcConfig));
  if (!state.showSmartMoneyConcepts) {
    state.showSmartMoneyConcepts = true;
    smartMoneyConceptsPrimitive.setVisible(true);
  }
  smartMoneyConceptsPrimitive.setConfig(smcConfig);
  smcConfigModal.classList.add('hidden');
  renderIndicatorsList();
  renderActiveIndicatorsStrip();
});

const bpbConfigModal = document.getElementById('bpb-config-modal');
const bpbConfigForm = document.getElementById('bpb-config-form');
const bpbCloseBtn = document.getElementById('bpb-close-btn');
const bpbCancelBtn = document.getElementById('bpb-cancel-btn');
const bpbResetBtn = document.getElementById('bpb-reset-btn');

function openBpbConfigModal() {
  document.getElementById('bpb-atr-len').value = String(bpbConfig.atrLength);
  document.getElementById('bpb-max-atr').value = String(bpbConfig.maxCandleATR);
  document.getElementById('bpb-max-body').value = String(bpbConfig.maxBodyPercent);
  document.getElementById('bpb-min-wick').value = String(bpbConfig.minWickPercent);
  document.getElementById('bpb-max-opp').value = String(bpbConfig.maxOppositeWick);
  document.getElementById('bpb-color').value = bpbConfig.color;
  bpbConfigModal.classList.remove('hidden');
}

bpbCloseBtn.addEventListener('click', () => bpbConfigModal.classList.add('hidden'));
bpbCancelBtn.addEventListener('click', () => bpbConfigModal.classList.add('hidden'));

document.querySelectorAll('[data-bpb-tab]').forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.bpbTab;
    document.querySelectorAll('[data-bpb-tab]').forEach((t) => t.classList.toggle('active', t === tab));
    document.getElementById('bpb-pane-inputs').classList.toggle('hidden', target !== 'inputs');
    document.getElementById('bpb-pane-style').classList.toggle('hidden', target !== 'style');
    document.getElementById('bpb-pane-visibility').classList.toggle('hidden', target !== 'visibility');
  });
});

bpbConfigModal.addEventListener('click', (e) => {
  if (e.target === bpbConfigModal) bpbConfigModal.classList.add('hidden');
});

bpbResetBtn.addEventListener('click', () => {
  bpbConfig = { ...DEFAULT_BPB_CONFIG };
  localStorage.setItem('tv_bpb_config', JSON.stringify(bpbConfig));
  bullishPinBarPrimitive.setConfig(bpbConfig);
  openBpbConfigModal();
  renderActiveIndicatorsStrip();
});

bpbConfigForm.addEventListener('submit', (e) => {
  e.preventDefault();
  bpbConfig = {
    atrLength: Math.max(1, Number(document.getElementById('bpb-atr-len').value) || 14),
    maxCandleATR: Math.max(0.1, Number(document.getElementById('bpb-max-atr').value) || 0.7),
    maxBodyPercent: Math.max(1, Number(document.getElementById('bpb-max-body').value) || 30),
    minWickPercent: Math.max(1, Number(document.getElementById('bpb-min-wick').value) || 60),
    maxOppositeWick: Math.max(0, Number(document.getElementById('bpb-max-opp').value) || 20),
    color: document.getElementById('bpb-color').value || '#00ff00',
  };
  localStorage.setItem('tv_bpb_config', JSON.stringify(bpbConfig));
  if (!state.showBullishPinBar) {
    state.showBullishPinBar = true;
    bullishPinBarPrimitive.setVisible(true);
  }
  bullishPinBarPrimitive.setConfig(bpbConfig);
  bpbConfigModal.classList.add('hidden');
  renderIndicatorsList();
  renderActiveIndicatorsStrip();
});

renderActiveIndicatorsStrip();

const TV_STAR_FILLED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width="16" height="16" fill="none"><path fill="currentColor" d="M9 1l2.35 4.76 5.26.77-3.8 3.7.9 5.24L9 13l-4.7 2.47.9-5.23-3.8-3.71 5.25-.77L9 1z"/></svg>`;
const TV_STAR_OUTLINE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width="16" height="16" fill="none"><path stroke="currentColor" d="M9 2.13l1.903 3.855.116.236.26.038 4.255.618-3.079 3.001-.188.184.044.259.727 4.237-3.805-2L9 12.434l-.233.122-3.805 2.001.727-4.237.044-.26-.188-.183-3.079-3.001 4.255-.618.26-.038.116-.236L9 2.13z"/></svg>`;

let indActiveTab = 'all';
const indRoundTabs = document.getElementById('ind-round-tabs');
if (indRoundTabs) {
  indRoundTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-ind-tab]');
    if (!tab) return;
    indActiveTab = tab.dataset.indTab;
    indRoundTabs.querySelectorAll('.ind-round-tab').forEach((el) => {
      const selected = el === tab;
      el.classList.toggle('selected', selected);
      el.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
    renderIndicatorsList();
  });
}

function renderIndicatorsList() {
  const q = indSearchInput.value.trim().toLowerCase();
  const filtered = INDICATORS_CATALOG.filter((ind) => {
    if (indActiveCat === 'favorites' && !indFavs.has(ind.id)) return false;
    if (indActiveTab === 'strategies') return false;
    if (q && !ind.name.toLowerCase().includes(q)) return false;
    return true;
  });

  if (filtered.length === 0) {
    indScriptList.innerHTML = '<div class="panel-empty">No matching indicators.</div>';
    return;
  }

  indScriptList.innerHTML = '';
  for (const ind of filtered) {
    const row = document.createElement('div');
    row.className = 'ind-script-row';
    const isFav = indFavs.has(ind.id);
    const active = ind.isActive();

    row.innerHTML = `
      <span class="ind-script-left">
        <button type="button" class="ind-star-btn${isFav ? ' fav' : ''}" title="${isFav ? 'Remove from favorites' : 'Add to favorites'}">${isFav ? TV_STAR_FILLED_SVG : TV_STAR_OUTLINE_SVG}</button>
        <span>${ind.name}</span>
      </span>
      <span class="ind-row-actions">
        ${ind.hasSettings ? '<button type="button" class="ind-gear-btn" title="Settings">⚙</button>' : ''}
        ${active ? '<span class="ind-active-check">✓</span>' : ''}
      </span>
    `;

    const gearBtn = row.querySelector('.ind-gear-btn');
    if (gearBtn) {
      gearBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        indicatorsModal.classList.add('hidden');
        ind.onSettings();
      });
    }

    row.querySelector('.ind-star-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      if (indFavs.has(ind.id)) indFavs.delete(ind.id);
      else indFavs.add(ind.id);
      localStorage.setItem('tv_fav_indicators', JSON.stringify([...indFavs]));
      renderIndicatorsList();
    });

    row.addEventListener('click', () => {
      ind.toggle();
      renderIndicatorsList();
      renderActiveIndicatorsStrip();
    });

    indScriptList.appendChild(row);
  }
}

const openIndicatorsModal = () => {
  indicatorsModal.classList.remove('hidden');
  indSearchInput.focus();
  indSearchInput.select();
  renderIndicatorsList();
};

indicatorsBtn.addEventListener('click', openIndicatorsModal);
document.getElementById('indicators-fav-btn')?.addEventListener('click', openIndicatorsModal);

indicatorsCloseBtn.addEventListener('click', () => {
  indicatorsModal.classList.add('hidden');
});

indicatorsModal.addEventListener('click', (e) => {
  if (e.target === indicatorsModal) indicatorsModal.classList.add('hidden');
});

indSearchInput.addEventListener('input', renderIndicatorsList);

indSidebar.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-ind-cat]');
  if (!btn) return;
  indActiveCat = btn.dataset.indCat;
  indSidebar.querySelectorAll('.ind-cat-btn').forEach((el) => {
    el.classList.toggle('active', el === btn);
  });
  renderIndicatorsList();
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
  utcClockEl.textContent = `${now.toTimeString().slice(0, 8)} UTC+5:30`;
}
updateUtcClock();
setInterval(updateUtcClock, 1000);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!lsConfigModal.classList.contains('hidden')) {
      lsConfigModal.classList.add('hidden');
      return;
    }
    if (!indicatorsModal.classList.contains('hidden')) {
      indicatorsModal.classList.add('hidden');
      return;
    }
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

let ospContext = null;
let justOpenedOsp = false;

function updateOrderSizeSummary() {
  if (!ospContext) return;
  const lot = Math.max(1, ospContext.lotSize || 1);
  const qty = Math.max(lot, Number(ospQtyInput.value) || lot);
  const refPrice = ospContext.price > 0
    ? ospContext.price
    : state.bars.length > 0
      ? state.bars[state.bars.length - 1].close
      : 0;
  const value = qty * refPrice;
  const lots = (qty / lot).toFixed(qty % lot === 0 ? 0 : 2);
  ospValueReadout.textContent = `${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} INR`;
  ospMarginVal.textContent = `${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} INR`;
  ospLotsCount.textContent = lots;
}

function closeOrderSizePopover() {
  orderSizePopover.classList.add('hidden');
  ospContext = null;
  let cleared = false;
  for (const item of tradeOverlaysPrimitive.items) {
    if (item.pressedQty) {
      item.pressedQty = false;
      cleared = true;
    }
  }
  if (cleared) tradeOverlaysPrimitive.refresh();
}

function openOrderSizePopover({
  anchorRect,
  preferLeft = false,
  initialQty,
  lotSize,
  price,
  onApply,
  buttonLabel = 'Apply',
}) {
  ospContext = {
    lotSize: Math.max(1, lotSize || 1),
    price: Number(price) || 0,
    onApply,
  };
  ospLotHint.textContent = `Lot: ${ospContext.lotSize}`;
  ospQtyInput.min = String(ospContext.lotSize);
  ospQtyInput.step = String(ospContext.lotSize);
  ospQtyInput.value = String(initialQty || ospContext.lotSize);
  ospApplyBtn.textContent = buttonLabel;
  updateOrderSizeSummary();

  orderSizePopover.classList.remove('hidden');
  const stageRect = chartStage.getBoundingClientRect();
  const popRect = orderSizePopover.getBoundingClientRect();
  const preferredLeft = preferLeft
    ? anchorRect.left - stageRect.left - popRect.width - 12
    : anchorRect.left - stageRect.left;
  const left = Math.max(
    12,
    Math.min(preferredLeft, stageRect.width - popRect.width - 12),
  );
  const preferredTop = preferLeft
    ? anchorRect.top - stageRect.top - popRect.height / 2
    : anchorRect.bottom - stageRect.top + 8;
  const top = Math.max(
    12,
    Math.min(preferredTop, stageRect.height - popRect.height - 12),
  );

  orderSizePopover.style.left = `${Math.round(left)}px`;
  orderSizePopover.style.top = `${Math.round(top)}px`;
  justOpenedOsp = true;
  requestAnimationFrame(() => {
    justOpenedOsp = false;
  });
  ospQtyInput.focus();
  ospQtyInput.select();
}

ospCloseBtn.addEventListener('click', closeOrderSizePopover);
ospQtyInput.addEventListener('input', updateOrderSizeSummary);

ospMinusLotBtn.addEventListener('click', () => {
  if (!ospContext) return;
  const lot = ospContext.lotSize;
  const cur = Number(ospQtyInput.value) || lot;
  ospQtyInput.value = String(Math.max(lot, cur - lot));
  updateOrderSizeSummary();
});

ospPlusLotBtn.addEventListener('click', () => {
  if (!ospContext) return;
  const lot = ospContext.lotSize;
  const cur = Number(ospQtyInput.value) || lot;
  ospQtyInput.value = String(cur + lot);
  updateOrderSizeSummary();
});

ospApplyBtn.addEventListener('click', () => {
  if (!ospContext) return;
  const lot = ospContext.lotSize;
  let qty = Math.max(lot, Number(ospQtyInput.value) || lot);
  if (qty % lot !== 0) {
    qty = Math.ceil(qty / lot) * lot;
  }
  const cb = ospContext.onApply;
  closeOrderSizePopover();
  cb?.(qty);
});

let draggingOrderItem = null;
let draggingBracket = null;

chartStage.addEventListener('mousedown', (e) => {
  if (!mainSeries) return;
  const rect = chartContainer.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  if (tradeOverlaysPrimitive.hitTestClose(x, y)) return;

  const bracketHit = tradeOverlaysPrimitive.hitTestBracket(x, y);
  if (bracketHit) {
    draggingBracket = {
      item: bracketHit.item,
      kind: bracketHit.kind,
      origPrice: bracketHit.item.price,
      price: bracketHit.item.price,
    };
    tradeOverlaysPrimitive.setBracketPreview({
      price: bracketHit.item.price,
      originPrice: bracketHit.item.price,
      qty: bracketHit.item.qty,
      kind: bracketHit.kind,
      isBuy: bracketHit.item.isBuy,
    });
    chart.applyOptions({ handleScroll: false, handleScale: false });
    e.preventDefault();
    return;
  }

  const orderHit = tradeOverlaysPrimitive.hitTestOrderPill(x, y);
  if (!orderHit) return;

  const isQtyPress = Boolean(tradeOverlaysPrimitive.hitTestOrderQty(x, y));
  if (isQtyPress) {
    orderHit.pressedQty = true;
    tradeOverlaysPrimitive.refresh();
  }

  draggingOrderItem = {
    item: orderHit,
    origPrice: orderHit.price,
    startY: e.clientY,
    moved: false,
  };
  chart.applyOptions({ handleScroll: false, handleScale: false });
  e.preventDefault();
});

window.addEventListener('mousemove', (e) => {
  if (draggingBracket && mainSeries) {
    const rect = chartContainer.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const rawPrice = mainSeries.coordinateToPrice(y);
    if (rawPrice === null || !Number.isFinite(rawPrice) || rawPrice <= 0) return;
    const snapped = Number((Math.round(rawPrice * 20) / 20).toFixed(2));
    draggingBracket.price = snapped;
    tradeOverlaysPrimitive.setBracketPreview({
      price: snapped,
      originPrice: draggingBracket.origPrice,
      qty: draggingBracket.item.qty,
      kind: draggingBracket.kind,
      isBuy: draggingBracket.item.isBuy,
    });
    return;
  }
  if (!draggingOrderItem || !mainSeries) return;
  if (Math.abs(e.clientY - draggingOrderItem.startY) >= 3) {
    draggingOrderItem.moved = true;
  }
  if (!draggingOrderItem.moved) return;
  const rect = chartContainer.getBoundingClientRect();
  const y = e.clientY - rect.top;
  const rawPrice = mainSeries.coordinateToPrice(y);
  if (rawPrice === null || !Number.isFinite(rawPrice) || rawPrice <= 0) return;

  const snapped = Number((Math.round(rawPrice * 20) / 20).toFixed(2));
  const { item } = draggingOrderItem;
  item.price = snapped;
  item.infoLabel = `${item.pillTag || item.orderType || 'L'} @ ${snapped.toFixed(2)}`;
  tradeOverlaysPrimitive.refresh();
});

window.addEventListener('mouseup', (e) => {
  if (draggingBracket) {
    const { item, kind, origPrice, price } = draggingBracket;
    draggingBracket = null;
    tradeOverlaysPrimitive.setBracketPreview(null);
    chart.applyOptions({ handleScroll: true, handleScale: true });
    if (price !== origPrice && price > 0) {
      upsertLocalBracket({ item, kind, price });
    }
    return;
  }
  if (!draggingOrderItem) return;
  const { item, origPrice, moved } = draggingOrderItem;
  draggingOrderItem = null;
  chart.applyOptions({ handleScroll: true, handleScale: true });
  if (moved && item.price !== origPrice && item.onModify) {
    item.pressedQty = false;
    tradeOverlaysPrimitive.refresh();
    void item.onModify(item.price);
  } else if (!moved && item.onModifyQty) {
    const rect = chartContainer.getBoundingClientRect();
    const qtyHit = tradeOverlaysPrimitive.hitTestOrderQty(e.clientX - rect.left, e.clientY - rect.top);
    if (!qtyHit) {
      item.pressedQty = false;
      tradeOverlaysPrimitive.refresh();
      return;
    }
    item.pressedQty = true;
    tradeOverlaysPrimitive.refresh();
    const fakeRect = {
      left: e.clientX,
      right: e.clientX,
      top: e.clientY,
      bottom: e.clientY,
    };
    openOrderSizePopover({
      anchorRect: fakeRect,
      preferLeft: true,
      initialQty: item.qty || state.lotSize,
      lotSize: item.lotSize || state.lotSize,
      price: item.price,
      buttonLabel: 'Update Order Qty',
      onApply: (newQty) => void item.onModifyQty(newQty),
    });
  }
});

chartStage.addEventListener('mousemove', (e) => {
  if (draggingOrderItem) {
    chartContainer.style.cursor = 'ns-resize';
    return;
  }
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
  const hitBracket = !hitClose ? tradeOverlaysPrimitive.hitTestBracket(x, y) : null;
  const hitZone = tradeOverlaysPrimitive.hitTestHoverZone(x, y);
  let hoverChanged = false;
  for (const item of tradeOverlaysPrimitive.items) {
    const nextClose = item === hitClose;
    const nextPill = item === hitZone || (hitBracket && hitBracket.item === item);
    const nextBracket = hitBracket && hitBracket.item === item ? hitBracket.kind : null;
    if (
      item.hoveredClose !== nextClose ||
      item.hoveredPill !== nextPill ||
      item.hoveredBracket !== nextBracket
    ) {
      item.hoveredClose = nextClose;
      item.hoveredPill = nextPill;
      item.hoveredBracket = nextBracket;
      hoverChanged = true;
    }
  }
  if (hoverChanged) tradeOverlaysPrimitive.refresh();
  chartContainer.style.cursor = '';
  chartStage.classList.toggle('plus-cursor', overBtn || Boolean(hitClose));
});

chartStage.addEventListener('mouseleave', () => {
  isHoveringPlusBtn = false;
  hoveredPrice = null;
  hoverPlusBtn.classList.remove('hidden', 'is-hovered');
  hoverPlusBtn.classList.add('hidden');
  chartStage.classList.remove('plus-cursor');
  let cleared = false;
  for (const item of tradeOverlaysPrimitive.items) {
    if (item.hoveredClose || item.hoveredPill) {
      item.hoveredClose = false;
      item.hoveredPill = false;
      cleared = true;
    }
  }
  if (cleared) tradeOverlaysPrimitive.refresh();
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
      hoverPlusBtn.style.right = `${Math.max(48, Math.round(scaleWidth + 3))}px`;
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
let ocStrikeSortAsc = true;
let lastOptionChainRender = null;

const ocExpLeftBtn = document.getElementById('oc-exp-left');
const ocExpRightBtn = document.getElementById('oc-exp-right');
const ocStrikeSortBtn = document.getElementById('oc-strike-sort-btn');

function updateOcPickerArrows() {
  if (!ocExpiriesEl || !ocExpLeftBtn || !ocExpRightBtn) return;
  const maxScroll = ocExpiriesEl.scrollWidth - ocExpiriesEl.clientWidth;
  ocExpLeftBtn.classList.toggle('hidden', ocExpiriesEl.scrollLeft <= 2);
  ocExpRightBtn.classList.toggle('hidden', maxScroll <= 2 || ocExpiriesEl.scrollLeft >= maxScroll - 2);
}

if (ocExpiriesEl) {
  ocExpiriesEl.addEventListener('scroll', updateOcPickerArrows);
}
if (ocExpLeftBtn) {
  ocExpLeftBtn.addEventListener('click', () => {
    ocExpiriesEl.scrollBy({ left: -180, behavior: 'smooth' });
  });
}
if (ocExpRightBtn) {
  ocExpRightBtn.addEventListener('click', () => {
    ocExpiriesEl.scrollBy({ left: 180, behavior: 'smooth' });
  });
}

document.querySelectorAll('.oc-strategy-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.oc-strategy-btn').forEach((b) => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
    });
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');
  });
});

if (ocStrikeSortBtn) {
  ocStrikeSortBtn.addEventListener('click', () => {
    ocStrikeSortAsc = !ocStrikeSortAsc;
    ocStrikeSortBtn.classList.toggle('desc', !ocStrikeSortAsc);
    if (lastOptionChainRender) {
      renderOptionChainRows(lastOptionChainRender.item, lastOptionChainRender.chain);
    }
  });
}

function resolveOptionChainTarget(symbolStr) {
  const sym = String(symbolStr || '').toUpperCase();
  if (sym.includes('BANKNIFTY') || sym.includes('NIFTYBANK')) {
    return { shortName: 'BANKNIFTY', symbol: 'NSE:NIFTYBANK-INDEX' };
  }
  if (sym.includes('FINNIFTY')) {
    return { shortName: 'FINNIFTY', symbol: 'NSE:FINNIFTY-INDEX' };
  }
  if (sym.includes('MIDCPNIFTY')) {
    return { shortName: 'MIDCPNIFTY', symbol: 'NSE:MIDCPNIFTY-INDEX' };
  }
  if (sym.includes('SENSEX')) {
    return { shortName: 'SENSEX', symbol: 'BSE:SENSEX-INDEX' };
  }
  if (sym.includes('BANKEX')) {
    return { shortName: 'BANKEX', symbol: 'BSE:BANKEX-INDEX' };
  }
  if (sym.includes('NIFTY') || sym.endsWith('CE') || sym.endsWith('PE')) {
    return { shortName: 'NIFTY', symbol: 'NSE:NIFTY50-INDEX' };
  }
  const rawName = (sym.includes(':') ? sym.split(':')[1] : sym).replace(/-EQ$|-INDEX$|FUT$/i, '');
  return { shortName: rawName || sym, symbol: symbolStr };
}

if (quickOptionsBtn) {
  quickOptionsBtn.addEventListener('click', () => {
    const target = resolveOptionChainTarget(state.symbol);
    symbolSearchModal.classList.remove('hidden');
    void loadOptionsChain(target);
  });
}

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
    let chain;
    if (state.feedSource === 'kotak') {
      const token = (kotakState.marketToken || kotakState.token || kotakState.envToken || '').trim();
      const baseUrl = (kotakState.baseUrl || 'https://cis.kotaksecurities.com').trim();
      const symUpper = String(item.symbol || '').toUpperCase();
      const exchange = symUpper.startsWith('BSE:')
        ? 'bse_fo'
        : symUpper.startsWith('MCX:')
          ? 'mcx_fo'
          : 'nse_fo';
      chain = await fetchKotakOptionChain({
        token,
        baseUrl,
        exchange,
        underlying: item.shortName || 'NIFTY',
        expiry: timestamp || '',
        count: 40,
      });
      for (const s of chain.strikes) {
        if (s.ce?.symbol && s.ce?.neoSymbol) {
          kotakNeoSymbolCache.set(s.ce.symbol.toUpperCase(), s.ce.neoSymbol);
        }
        if (s.pe?.symbol && s.pe?.neoSymbol) {
          kotakNeoSymbolCache.set(s.pe.symbol.toUpperCase(), s.pe.neoSymbol);
        }
      }
    } else {
      chain = await fetchFyersOptionChain({
        auth: state.auth || state.envAuth,
        symbol: item.symbol,
        strikecount: 12,
        timestamp,
      });
    }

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
        const isActive = String(exp.expiry) === String(activeExp);
        btn.className = `oc-exp-btn${isActive ? ' active' : ''}`;
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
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
    requestAnimationFrame(updateOcPickerArrows);

    if (chain.strikes.length === 0) {
      lastOptionChainRender = null;
      ocRowsEl.innerHTML = '<div class="panel-empty">No option strikes returned for this symbol.</div>';
      return;
    }

    lastOptionChainRender = { item, chain };
    renderOptionChainRows(item, chain);
  } catch (err) {
    ocRowsEl.innerHTML = `<div class="panel-empty">${err.message || 'Failed to load option chain'}</div>`;
  }
}

function renderOptionChainRows(item, chain) {
  const maxOi = Math.max(
    1,
    ...chain.strikes.flatMap((s) => [s.ce?.oi || 0, s.pe?.oi || 0]),
  );

  const orderedStrikes = ocStrikeSortAsc ? chain.strikes : [...chain.strikes].reverse();

  ocRowsEl.innerHTML = '';
  let spotInserted = false;

  for (const row of orderedStrikes) {
    if (
      !spotInserted &&
      chain.spotPrice !== null &&
      (ocStrikeSortAsc ? row.strike >= chain.spotPrice : row.strike <= chain.spotPrice)
    ) {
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

  requestAnimationFrame(() => {
    const spotEl = ocRowsEl.querySelector('.oc-spot-divider');
    if (spotEl) {
      ocRowsEl.scrollTop = Math.max(
        0,
        spotEl.offsetTop - ocRowsEl.offsetTop - ocRowsEl.clientHeight / 2 + spotEl.offsetHeight / 2,
      );
    } else {
      ocRowsEl.scrollTop = Math.max(0, (ocRowsEl.scrollHeight - ocRowsEl.clientHeight) / 2);
    }
  });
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
  const currentQuery = (symbolPillLabel?.textContent || state.symbol.split(':').pop() || '').trim();
  symbolSearchInput.value = currentQuery;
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

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    void document.documentElement.requestFullscreen?.();
  } else {
    void document.exitFullscreen?.();
  }
}

function syncFullscreenSwitchUI() {
  const isFs = Boolean(document.fullscreenElement);
  fullscreenBtn?.classList.toggle('is-fullscreen', isFs);
  if (fullscreenBtn) {
    fullscreenBtn.title = isFs ? 'Exit Fullscreen (F)' : 'Fullscreen (F)';
  }
}

document.addEventListener('fullscreenchange', syncFullscreenSwitchUI);
fullscreenBtn.addEventListener('click', toggleFullscreen);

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
railAlertsBtn?.addEventListener('click', () => openPanelTab('objects'));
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
  state.isLive = true;
  if (canStartActiveFeed()) {
    setFyersStatus('connecting', 'Reconnecting...');
    startFyersConnection({ auth: state.auth || '', symbol: state.symbol, silent: true });
  } else if (state.feedSource === 'kotak') {
    hubKotakBtn?.click();
  } else {
    void openFyersLoginTab({ force: true, appId: state.fyersAppId || DEFAULT_FYERS_APP_ID }).catch(() => {});
  }
});

fitBtn.addEventListener('click', () => {
  chart.priceScale('right').applyOptions({ autoScale: true });
  chart.timeScale().fitContent();
  fitBtn.classList.add('active');
});

document.getElementById('chart-zoom-out-btn')?.addEventListener('click', () => {
  const range = chart.timeScale().getVisibleLogicalRange();
  if (!range) return;
  const pad = Math.max(4, (range.to - range.from) * 0.2);
  chart.timeScale().setVisibleLogicalRange({ from: range.from - pad, to: range.to + pad });
});

document.getElementById('chart-zoom-in-btn')?.addEventListener('click', () => {
  const range = chart.timeScale().getVisibleLogicalRange();
  if (!range) return;
  const span = range.to - range.from;
  if (span <= 8) return;
  const pad = span * 0.15;
  chart.timeScale().setVisibleLogicalRange({ from: range.from + pad, to: range.to - pad });
});

document.getElementById('chart-scroll-left-btn')?.addEventListener('click', () => {
  const range = chart.timeScale().getVisibleLogicalRange();
  if (!range) return;
  const step = Math.max(5, (range.to - range.from) * 0.25);
  chart.timeScale().setVisibleLogicalRange({ from: range.from - step, to: range.to - step });
});

document.getElementById('chart-scroll-right-btn')?.addEventListener('click', () => {
  const range = chart.timeScale().getVisibleLogicalRange();
  if (!range) return;
  const step = Math.max(5, (range.to - range.from) * 0.25);
  chart.timeScale().setVisibleLogicalRange({ from: range.from + step, to: range.to + step });
});

document.getElementById('chart-reset-btn')?.addEventListener('click', () => {
  chart.priceScale('right').applyOptions({ autoScale: true });
  fitTodayCandles();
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
  updatePriceCountdownPill();
}

const priceCountdownPill = document.getElementById('price-countdown-pill');
const pcpPriceEl = document.getElementById('pcp-price');
const pcpTimerEl = document.getElementById('pcp-timer');

function updatePriceCountdownPill() {
  if (!priceCountdownPill || !mainSeries || !state.bars || state.bars.length === 0) {
    priceCountdownPill?.classList.add('hidden');
    return;
  }
  const last = state.bars[state.bars.length - 1];
  const y = mainSeries.priceToCoordinate(last.close);
  if (y === null || !Number.isFinite(y)) {
    priceCountdownPill.classList.add('hidden');
    return;
  }
  const maxY = Math.max(24, chartContainer.clientHeight - 44);
  const clampedY = Math.max(20, Math.min(maxY, y));
  const cs = getEffectiveChartColors();
  const isUp = last.close >= last.open;
  const bg =
    state.chartType === 'candlestick' || state.chartType === 'bar'
      ? isUp
        ? cs.upColor
        : cs.downColor
      : '#2962ff';

  const scaleW = chart.priceScale('right').width();
  if (scaleW > 20) {
    priceCountdownPill.style.minWidth = `${Math.max(54, Math.round(scaleW - 8))}px`;
  }
  priceCountdownPill.style.top = `${Math.round(clampedY)}px`;
  priceCountdownPill.style.background = bg;
  if (pcpPriceEl) {
    pcpPriceEl.textContent = Number(last.close).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  if (pcpTimerEl) {
    pcpTimerEl.textContent = countdownPrimitive.countdownText || '--:--';
  }
  priceCountdownPill.classList.remove('hidden');
}

chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
  requestAnimationFrame(updatePriceCountdownPill);
});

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
  activeTradingSymbol: '',
  localBrackets: loadLocalBrackets(),
};

function loadLocalBrackets() {
  try {
    const raw = localStorage.getItem('tv_local_brackets');
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalBrackets() {
  try {
    localStorage.setItem('tv_local_brackets', JSON.stringify(kotakState.localBrackets));
  } catch {
    // ignore storage errors
  }
}

function setKotakOrderStatus(status, message) {
  kotakDot.classList.remove('connected', 'connecting', 'error');
  kotakModalStatus.classList.remove('connected', 'error', 'neutral');
  const connectSvg =
    '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7 11l4-4"/><path d="M9.5 4.5l1.75-1.75a2.5 2.5 0 0 1 3.5 3.5L13 8"/><path d="M8.5 13.5l-1.75 1.75a2.5 2.5 0 0 1-3.5-3.5L5 10"/></svg>';
  const disconnectSvg =
    '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 5.5 14 4a2.4 2.4 0 0 0-3.4-3.4L9.1 2.1"/><path d="M5.5 12.5 4 14a2.4 2.4 0 0 0 3.4 3.4l1.5-1.5"/><path d="M3 3l12 12"/></svg>';

  brokerToggleBtn?.classList.remove(
    'status-connected',
    'status-connecting',
    'status-error',
    'status-disconnected',
  );

  if (status === 'connected') {
    kotakDot.classList.add('connected');
    kotakModalStatus.classList.add('connected');
    kotakStatusLabel.textContent = 'Kotak Neo · Live';
    brokerToggleBtn?.classList.add('status-connected');
    if (kotakConnectBtn) kotakConnectBtn.innerHTML = `${disconnectSvg}<span>Disconnect</span>`;
  } else if (status === 'connecting') {
    kotakDot.classList.add('connecting');
    kotakModalStatus.classList.add('neutral');
    kotakStatusLabel.textContent = 'Kotak Neo · Connecting';
    brokerToggleBtn?.classList.add('status-connecting');
    if (kotakConnectBtn) kotakConnectBtn.innerHTML = `${connectSvg}<span>Connecting...</span>`;
  } else if (status === 'error') {
    kotakDot.classList.add('error');
    kotakModalStatus.classList.add('error');
    kotakStatusLabel.textContent = 'Kotak Neo · Error';
    brokerToggleBtn?.classList.add('status-error');
    if (kotakConnectBtn) kotakConnectBtn.innerHTML = `${connectSvg}<span>Connect Broker</span>`;
  } else {
    kotakModalStatus.classList.add('neutral');
    kotakStatusLabel.textContent = 'Kotak Neo';
    brokerToggleBtn?.classList.add('status-disconnected');
    if (kotakConnectBtn) kotakConnectBtn.innerHTML = `${connectSvg}<span>Connect Broker</span>`;
  }
  kotakModalStatus.textContent = message;
  if (kotakLogoutBtn) {
    const hasSession = Boolean(kotakState.stopStream || kotakState.token || kotakState.sid || kotakState.envConfigured);
    kotakLogoutBtn.classList.toggle('hidden', !hasSession);
  }
  updateTradePillUI?.();
}

const candlesActivity = [];

function appendCandlesActivity(text) {
  if (!candlesActivityLog) return;
  const ts = new Date().toTimeString().slice(0, 8);
  candlesActivity.unshift(`[${ts}] ${text}`);
  if (candlesActivity.length > 50) candlesActivity.length = 50;
  candlesActivityLog.innerHTML = candlesActivity
    .map((line) => `<div class="activity-row">${line}</div>`)
    .join('');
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
  if (pos.netQty !== undefined && pos.netQty !== null && pos.netQty !== '') {
    return Number(pos.netQty) || 0;
  }
  const buyQty = (Number(pos.flBuyQty ?? 0) || 0) + (Number(pos.cfBuyQty ?? 0) || 0);
  const sellQty = (Number(pos.flSellQty ?? 0) || 0) + (Number(pos.cfSellQty ?? 0) || 0);
  if (buyQty !== 0 || sellQty !== 0) {
    return buyQty - sellQty;
  }
  return Number(pos.qty ?? 0) || 0;
}

function normalizePositionAvg(pos, qty) {
  const direct = Number(pos.buyAvg ?? pos.sellAvg ?? pos.avgPrc ?? 0) || 0;
  if (direct > 0) return direct;

  const mult = Number(pos.multiplier ?? 1) || 1;
  const isLong = qty > 0;
  if (isLong) {
    const buyQty = (Number(pos.flBuyQty ?? 0) || 0) + (Number(pos.cfBuyQty ?? 0) || 0) || Math.abs(qty);
    const buyAmt = (Number(pos.buyAmt ?? 0) || 0) + (Number(pos.cfBuyAmt ?? 0) || 0);
    if (buyQty > 0 && buyAmt > 0) return buyAmt / (buyQty * mult);
  } else {
    const sellQty = (Number(pos.flSellQty ?? 0) || 0) + (Number(pos.cfSellQty ?? 0) || 0) || Math.abs(qty);
    const sellAmt = (Number(pos.sellAmt ?? 0) || 0) + (Number(pos.cfSellAmt ?? 0) || 0);
    if (sellQty > 0 && sellAmt > 0) return sellAmt / (sellQty * mult);
  }
  return 0;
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
  const allPositions = kotakState.positions || [];
  posCountEl.textContent = String(allPositions.length);

  let totalUnrealized = 0;
  let totalRealized = 0;

  for (const p of allPositions) {
    const explicitRpnl = p.realisedPnl ?? p.rpnl;
    if (explicitRpnl !== undefined && explicitRpnl !== null && explicitRpnl !== '') {
      totalRealized += Number(explicitRpnl) || 0;
    } else if (normalizePositionQty(p) === 0) {
      const buyAmt = (Number(p.buyAmt ?? 0) || 0) + (Number(p.cfBuyAmt ?? 0) || 0);
      const sellAmt = (Number(p.sellAmt ?? 0) || 0) + (Number(p.cfSellAmt ?? 0) || 0);
      totalRealized += sellAmt - buyAmt;
    }
  }

  if (allPositions.length === 0) {
    positionsTbody.innerHTML =
      '<tr><td colspan="8" class="table-empty">No Kotak Neo positions for today.</td></tr>';
  } else {
    const sorted = [...allPositions].sort((a, b) => {
      const qa = normalizePositionQty(a) !== 0 ? 0 : 1;
      const qb = normalizePositionQty(b) !== 0 ? 0 : 1;
      return qa - qb;
    });

    positionsTbody.innerHTML = '';
    for (const pos of sorted) {
      const qty = normalizePositionQty(pos);
      const isClosed = qty === 0;
      const isLong = qty > 0;
      const absQty = Math.abs(qty);
      const sym = pos.trdSym || pos.sym || '--';

      if (isClosed) {
        const mult = Number(pos.multiplier ?? 1) || 1;
        const buyQty = (Number(pos.flBuyQty ?? 0) || 0) + (Number(pos.cfBuyQty ?? 0) || 0);
        const buyAmt = (Number(pos.buyAmt ?? 0) || 0) + (Number(pos.cfBuyAmt ?? 0) || 0);
        const sellQty = (Number(pos.flSellQty ?? 0) || 0) + (Number(pos.cfSellQty ?? 0) || 0);
        const sellAmt = (Number(pos.sellAmt ?? 0) || 0) + (Number(pos.cfSellAmt ?? 0) || 0);
        const avgBuy = buyQty > 0 ? buyAmt / (buyQty * mult) : 0;
        const avgSell = sellQty > 0 ? sellAmt / (sellQty * mult) : 0;
        const explicitRpnl = pos.realisedPnl ?? pos.rpnl;
        const rpnl =
          explicitRpnl !== undefined && explicitRpnl !== null && explicitRpnl !== ''
            ? Number(explicitRpnl) || 0
            : sellAmt - buyAmt;

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><span class="broker-sym-pill">${sym}</span></td>
          <td style="color:#787b86;">Closed</td>
          <td>0</td>
          <td>${avgBuy > 0 ? avgBuy.toFixed(2) : '--'}</td>
          <td>${avgSell > 0 ? avgSell.toFixed(2) : '--'}</td>
          <td class="${hidePnl ? '' : rpnl >= 0 ? 'pnl-pos' : 'pnl-neg'}">${hidePnl ? '••••' : `${rpnl >= 0 ? '+' : ''}${rpnl.toFixed(2)}`}</td>
          <td>${pos.prod || 'NRML'}</td>
          <td></td>
        `;
        tr.addEventListener('click', () => {
          void openChartForKotakSymbol(pos);
        });
        positionsTbody.appendChild(tr);
        continue;
      }

      const avg = normalizePositionAvg(pos, qty);
      const ltp =
        Number(pos.ltp ?? 0) ||
        (state.bars.length > 0 ? state.bars[state.bars.length - 1].close : avg);
      const pnl = Number(pos.urPnl ?? pos.mtm ?? (ltp - avg) * qty) || 0;
      totalUnrealized += pnl;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><span class="broker-sym-pill">${sym}</span></td>
        <td class="${isLong ? 'side-long' : 'side-short'}">${isLong ? 'Long' : 'Short'}</td>
        <td>${absQty}</td>
        <td>${avg.toFixed(2)}</td>
        <td>${ltp.toFixed(2)}</td>
        <td class="${hidePnl ? '' : pnl >= 0 ? 'pnl-pos' : 'pnl-neg'}">${hidePnl ? '••••' : `${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}`}</td>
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

  if (hidePnl) {
    brokerUnrealizedEl.textContent = '••••';
    brokerUnrealizedEl.className = 'neutral';
    brokerRealizedEl.textContent = '••••';
    brokerRealizedEl.className = 'neutral';
  } else {
    brokerUnrealizedEl.textContent = `${totalUnrealized >= 0 ? '+' : ''}${totalUnrealized.toFixed(2)}`;
    brokerUnrealizedEl.className = totalUnrealized >= 0 ? 'up' : 'down';
    brokerRealizedEl.textContent = `${totalRealized >= 0 ? '+' : ''}${totalRealized.toFixed(2)}`;
    brokerRealizedEl.className = totalRealized >= 0 ? 'up' : 'down';
  }
}

function isOpenOrderStatus(status = '') {
  const s = String(status).toLowerCase().trim();
  if (!s) return false;
  if (
    s.includes('cancel') ||
    s.includes('reject') ||
    s.includes('complete') ||
    s.includes('traded')
  ) {
    return false;
  }
  return (
    s.includes('open') ||
    s.includes('pending') ||
    s.includes('req received') ||
    s.includes('after market')
  );
}

function getOrderSortTime(ord) {
  const boe = Number(ord.boeSec ?? ord.uSec ?? 0);
  if (Number.isFinite(boe) && boe > 0) return boe;
  const parsed = Date.parse(ord.ordDtTm || ord.ordEntTm || '');
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

let ordersFilter = 'working';
const ORDER_FILTER_LABELS = {
  all: 'All',
  working: 'Working',
  inactive: 'Inactive',
  filled: 'Filled',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
};

function classifyOrderCategory(ord) {
  const s = String(ord.ordSt || ord.stat || '').toLowerCase();
  if (isOpenOrderStatus(s)) return 'working';
  if (s.includes('cancel')) return 'cancelled';
  if (s.includes('reject')) return 'rejected';
  if (s === 'complete' || s === 'traded' || s.includes('filled')) return 'filled';
  return 'inactive';
}

function renderKotakOrders() {
  const sortedOrders = [...kotakState.orders].sort(
    (a, b) => getOrderSortTime(b) - getOrderSortTime(a),
  );
  const counts = { all: sortedOrders.length, working: 0, inactive: 0, filled: 0, cancelled: 0, rejected: 0 };
  for (const ord of sortedOrders) {
    counts[classifyOrderCategory(ord)] += 1;
  }
  document.querySelectorAll('[data-ofm-count]').forEach((el) => {
    const key = el.dataset.ofmCount;
    const n = counts[key] || 0;
    el.textContent = n > 0 ? String(n) : '';
  });

  const filterLabelEl = document.getElementById('orders-filter-label');
  if (filterLabelEl) {
    filterLabelEl.textContent = ORDER_FILTER_LABELS[ordersFilter] || 'All';
  }
  const visibleOrders =
    ordersFilter === 'all'
      ? sortedOrders
      : sortedOrders.filter((ord) => classifyOrderCategory(ord) === ordersFilter);

  ordCountEl.textContent = String(visibleOrders.length);
  if (visibleOrders.length === 0) {
    ordersTbody.innerHTML =
      '<tr><td colspan="9" class="table-empty">No Kotak Neo orders in this filter.</td></tr>';
    return;
  }

  ordersTbody.innerHTML = '';
  for (const ord of visibleOrders) {
    const sym = ord.trdSym || ord.sym || '--';
    const side = ord.trnsTp === 'B' ? 'Buy' : 'Sell';
    const qty = ord.qty ?? ord.fldQty ?? '--';
    const type = ord.prcTp || '--';
    const price = Number(ord.prc ?? ord.avgPrc ?? 0).toFixed(2);
    const status = ord.ordSt || ord.stat || '--';
    const timeStr = ord.ordDtTm || ord.ordEntTm || '--';
    const orderId = ord.nOrdNo || ord.ordNo || '';
    const isOpen = isOpenOrderStatus(status);

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="broker-sym-pill">${sym}</span></td>
      <td class="${side === 'Buy' ? 'side-long' : 'side-short'}">${side}</td>
      <td>${qty}</td>
      <td>${type}</td>
      <td>${price}</td>
      <td>${status}</td>
      <td>${timeStr}</td>
      <td>${orderId}</td>
      <td>${isOpen && orderId ? '<button type="button" class="object-remove modify-btn" title="Modify Price">✎</button><button type="button" class="object-remove cancel-btn" title="Cancel Order">✕</button>' : '--'}</td>
    `;
    tr.addEventListener('click', (e) => {
      if (e.target.closest('.object-remove')) return;
      void openChartForKotakSymbol(ord);
    });
    const modifyBtn = tr.querySelector('.modify-btn');
    if (modifyBtn) {
      modifyBtn.addEventListener('click', async () => {
        const current = Number(ord.trgPrc) > 0 ? Number(ord.trgPrc) : Number(ord.prc || 0);
        const input = window.prompt(`Modify ${sym} price:`, current.toFixed(2));
        const nextPrice = Number(input);
        if (!Number.isFinite(nextPrice) || nextPrice <= 0) return;
        const isSl = String(ord.prcTp || '').toUpperCase() === 'SL';
        const isBuyOrd = ord.trnsTp === 'B';
        const limitPrc = isSl
          ? isBuyOrd
            ? Number((nextPrice + 0.6).toFixed(2))
            : Number(Math.max(0.05, nextPrice - 0.6).toFixed(2))
          : nextPrice;
        try {
          await modifyBrintoKotakOrder({
            orderNumber: orderId,
            exchangeSegment: ord.exSeg || 'nse_fo',
            tradingSymbol: sym,
            transactionType: ord.trnsTp || 'B',
            quantity: String(qty),
            product: ord.prod || 'NRML',
            orderType: ord.prcTp || 'L',
            price: String(limitPrc),
            validity: ord.vldt || 'DAY',
            instrumentToken: ord.tok || '',
            filledQuantity: String(ord.fldQty ?? 0),
            disclosedQuantity: String(ord.dscQty ?? 0),
            marketProtection: '0',
            dateDays: 'NA',
            triggerPrice: isSl ? String(nextPrice) : '0',
            amo: isOpenOrderStatus(ord.ordSt) && String(ord.ordGenTp || '').toUpperCase() === 'AMO' ? 'YES' : undefined,
          });
          appendKotakActivity(`Modified order ${orderId} → ${nextPrice.toFixed(2)}`);
          void refreshKotakData();
        } catch (err) {
          appendKotakActivity(`Modify failed: ${err.message}`);
        }
      });
    }
    const cancelBtn = tr.querySelector('.cancel-btn');
    if (cancelBtn) {
      const isAmo =
        String(ord.ordGenTp || '').toUpperCase() === 'AMO' ||
        String(status).toLowerCase().includes('after market')
          ? 'YES'
          : 'NO';
      cancelBtn.addEventListener('click', async () => {
        try {
          await cancelKotakOrder({
            orderNumber: orderId,
            amo: isAmo,
            tradingSymbol: sym,
          });
          removeLocalBracketsForOrder(orderId, sym);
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

function findLocalBracketForOrder(orderId, sym) {
  return kotakState.localBrackets.find(
    (b) => (orderId && b.parentId === orderId) || (!orderId && b.tradingSymbol === sym),
  );
}

function removeLocalBracketsForOrder(orderId, sym) {
  const before = kotakState.localBrackets.length;
  kotakState.localBrackets = kotakState.localBrackets.filter(
    (b) => !((orderId && b.parentId === orderId) || (!orderId && sym && b.tradingSymbol === sym)),
  );
  if (kotakState.localBrackets.length !== before) {
    saveLocalBrackets();
    syncChartTradeOverlays();
  }
}

function upsertLocalBracket({ item, kind, price }) {
  const parentId = item.parentId || item.tradingSymbol || getKotakTradingSymbol();
  const tradingSymbol = item.tradingSymbol || getKotakTradingSymbol();
  let bracket = kotakState.localBrackets.find((b) => b.parentId === parentId);
  if (!bracket) {
    bracket = {
      parentId,
      tradingSymbol,
      isBuy: item.isBuy,
      qty: Math.abs(item.qty) || state.lotSize || 1,
      parentFilled: item.kind === 'position',
      tpPrice: null,
      slPrice: null,
      executed: false,
    };
    kotakState.localBrackets.push(bracket);
  }
  if (kind === 'tp') bracket.tpPrice = price;
  else bracket.slPrice = price;

  saveLocalBrackets();
  showToast({
    title: `Local ${kind.toUpperCase()} set on`,
    symbol: state.symbol,
    side: bracket.isBuy ? 'buy' : 'sell',
    sideLabel: `${bracket.isBuy ? 'Buy' : 'Sell'} ${bracket.qty}`,
    priceText: `at ${price.toFixed(2)}`,
    type: kind === 'tp' ? 'success' : 'info',
  });

  if (bracket.parentFilled) {
    void processFilledBracket(bracket);
  }
  syncChartTradeOverlays();
}

async function processFilledBracket(bracket) {
  if (!bracket || bracket.executed) return;
  const hasTp = Number.isFinite(bracket.tpPrice) && bracket.tpPrice > 0;
  const hasSl = Number.isFinite(bracket.slPrice) && bracket.slPrice > 0;
  if (!hasTp && !hasSl) return;

  const oppSide = bracket.isBuy ? 'S' : 'B';
  const qtyStr = String(bracket.qty);

  // If SL is set (with or without TP), always place SL-M via placeBrintoKotakOrder()
  if (hasSl && !bracket.slPlaced) {
    bracket.slPlaced = true;
    if (!hasTp) bracket.executed = true;
    saveLocalBrackets();
    try {
      const res = await placeBrintoKotakOrder({
        tradingSymbol: bracket.tradingSymbol,
        transactionType: oppSide,
        quantity: qtyStr,
        product: 'NRML',
        orderType: 'SL-M',
        price: '0',
        triggerPrice: String(bracket.slPrice.toFixed(2)),
        validity: 'DAY',
      });
      bracket.slOrderNumber = String(res?.nOrdNo || res?.result || '');
      saveLocalBrackets();
      appendKotakActivity(
        `SL-M placed @ ${bracket.slPrice.toFixed(2)} for ${bracket.tradingSymbol}${hasTp ? ` (Local TP @ ${bracket.tpPrice.toFixed(2)})` : ''}`,
      );
      showToast({
        title: 'SL-M order placed on',
        symbol: state.symbol,
        side: oppSide === 'B' ? 'buy' : 'sell',
        sideLabel: `${oppSide === 'B' ? 'Buy' : 'Sell'} ${qtyStr}`,
        priceText: `at ${bracket.slPrice.toFixed(2)}`,
        type: oppSide === 'B' ? 'buy' : 'sell',
      });
      void refreshKotakData();
    } catch (err) {
      bracket.slPlaced = false;
      bracket.executed = false;
      saveLocalBrackets();
      appendKotakActivity(`SL-M failed: ${err.message}`);
      showToast({ title: 'SL-M Failed', message: err.message, type: 'error', duration: 5000 });
    }
    return;
  }

  // Only TP set -> place Limit order via API once parent order filled
  if (hasTp && !hasSl) {
    bracket.executed = true;
    saveLocalBrackets();
    try {
      await placeBrintoKotakOrder({
        tradingSymbol: bracket.tradingSymbol,
        transactionType: oppSide,
        quantity: qtyStr,
        product: 'NRML',
        orderType: 'L',
        price: String(bracket.tpPrice.toFixed(2)),
        triggerPrice: '0',
        validity: 'DAY',
      });
      appendKotakActivity(`TP Limit placed @ ${bracket.tpPrice.toFixed(2)} for ${bracket.tradingSymbol}`);
      showToast({
        title: 'Take Profit order placed on',
        symbol: state.symbol,
        side: oppSide === 'B' ? 'buy' : 'sell',
        sideLabel: `${oppSide === 'B' ? 'Buy' : 'Sell'} ${qtyStr}`,
        priceText: `at ${bracket.tpPrice.toFixed(2)}`,
        type: 'success',
      });
      void refreshKotakData();
    } catch (err) {
      bracket.executed = false;
      saveLocalBrackets();
      appendKotakActivity(`TP Limit failed: ${err.message}`);
      showToast({ title: 'TP Order Failed', message: err.message, type: 'error', duration: 5000 });
    }
  }
}

function evaluateLocalBracketsOnTick(ltp) {
  if (!Number.isFinite(ltp) || kotakState.localBrackets.length === 0) return;

  for (const bracket of kotakState.localBrackets) {
    if (!bracket.parentFilled || bracket.executed) continue;
    if (!isSameChartSymbol(bracket.tradingSymbol)) continue;

    const hasTp = Number.isFinite(bracket.tpPrice) && bracket.tpPrice > 0;
    const hasSl = Number.isFinite(bracket.slPrice) && bracket.slPrice > 0;
    if (!hasTp || !hasSl) continue; // Single-leg brackets are handled on broker

    const hitTp = bracket.isBuy ? ltp >= bracket.tpPrice : ltp <= bracket.tpPrice;
    if (!hitTp) continue;

    bracket.executed = true;
    saveLocalBrackets();
    const oppSide = bracket.isBuy ? 'S' : 'B';

    const openSlOrder = kotakState.orders.find((ord) => {
      const id = String(ord.nOrdNo || ord.ordNo || '');
      const status = String(ord.ordSt || ord.stat || '').toLowerCase();
      if (!isOpenOrderStatus(status)) return false;
      if (bracket.slOrderNumber && id === bracket.slOrderNumber) return true;
      return (
        String(ord.trdSym || ord.sym || '').toUpperCase() === bracket.tradingSymbol.toUpperCase() &&
        ord.trnsTp === oppSide &&
        String(ord.prcTp || '').toUpperCase().startsWith('SL')
      );
    });

    const exitPromise = openSlOrder
      ? modifyBrintoKotakOrder({
          orderNumber: String(openSlOrder.nOrdNo || openSlOrder.ordNo),
          exchangeSegment: openSlOrder.exSeg || 'nse_fo',
          tradingSymbol: openSlOrder.trdSym || bracket.tradingSymbol,
          transactionType: oppSide,
          quantity: String(openSlOrder.qty ?? bracket.qty),
          product: openSlOrder.prod || 'NRML',
          orderType: 'MKT',
          price: '0',
          validity: openSlOrder.vldt || 'DAY',
          instrumentToken: openSlOrder.tok || '',
          filledQuantity: String(openSlOrder.fldQty ?? 0),
          disclosedQuantity: String(openSlOrder.dscQty ?? 0),
          marketProtection: '0',
          dateDays: 'NA',
          triggerPrice: '0',
        })
      : placeBrintoKotakOrder({
          tradingSymbol: bracket.tradingSymbol,
          transactionType: oppSide,
          quantity: String(bracket.qty),
          product: 'NRML',
          orderType: 'MKT',
          price: '0',
          triggerPrice: '0',
          validity: 'DAY',
        });

    void exitPromise
      .then(() => {
        appendKotakActivity(`Local TP hit @ ${ltp.toFixed(2)} → ${openSlOrder ? 'Modified SL-M to MKT' : 'Placed MKT exit'}`);
        showToast({
          title: 'Take Profit Hit (Market)',
          symbol: state.symbol,
          side: oppSide === 'B' ? 'buy' : 'sell',
          sideLabel: `${oppSide === 'B' ? 'Buy' : 'Sell'} ${bracket.qty}`,
          priceText: `at ${ltp.toFixed(2)}`,
          type: 'success',
        });
        void refreshKotakData();
      })
      .catch((err) => {
        appendKotakActivity(`TP Market exit failed: ${err.message}`);
        showToast({ title: 'TP Exit Failed', message: err.message, type: 'error', duration: 5000 });
      });
  }
}

function checkFilledParentOrders() {
  let changed = false;
  for (const ord of kotakState.orders) {
    const st = String(ord.ordSt || ord.stat || '').toLowerCase();
    if (st !== 'complete' && st !== 'traded') continue;
    const orderId = ord.nOrdNo || ord.ordNo || '';
    const sym = ord.trdSym || ord.sym || '';
    const bracket = findLocalBracketForOrder(orderId, sym);
    if (bracket && !bracket.parentFilled) {
      bracket.parentFilled = true;
      changed = true;
      void processFilledBracket(bracket);
    }
  }
  if (changed) saveLocalBrackets();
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

    const avg = normalizePositionAvg(pos, qty);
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

    const posBracket = findLocalBracketForOrder(sym, sym);
    items.push({
      kind: 'position',
      parentId: sym,
      tradingSymbol: sym,
      hasTp: Boolean(posBracket && !posBracket.executed && Number(posBracket.tpPrice) > 0),
      hasSl: Boolean(posBracket && !posBracket.executed && Number(posBracket.slPrice) > 0),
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
          showToast({ title: `Closing ${sym}`, message: `Market order (${Math.abs(qty)})`, type: 'info' });
          void refreshKotakData();
        } catch (err) {
          appendKotakActivity(`Close failed: ${err.message}`);
          showToast({ title: 'Close Failed', message: err.message, type: 'error', duration: 5000 });
        }
      },
    });
  }

  // Open pending orders on current symbol
  for (const ord of kotakState.orders) {
    if (!isSameChartSymbol(ord)) continue;
    const status = String(ord.ordSt || ord.stat || '').toLowerCase();
    if (!isOpenOrderStatus(status)) continue;

    const prc = Number(ord.prc ?? 0) || 0;
    const trgPrc = Number(ord.trgPrc ?? 0) || 0;
    const displayPrice = trgPrc > 0 ? trgPrc : prc;
    if (displayPrice <= 0) continue;

    const isBuy = ord.trnsTp === 'B';
    const qty = ord.qty ?? ord.fldQty ?? '';
    const orderId = ord.nOrdNo || ord.ordNo || '';
    const color = isBuy ? '#2962ff' : '#f23645';

    if (prc > 0) {
      const prcLine = mainSeries.createPriceLine({
        price: prc,
        color,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        priceLineVisible: trgPrc > 0 && trgPrc !== prc,
        title: '',
      });
      state.brokerPriceLines.push(prcLine);
    }

    if (trgPrc > 0) {
      const trgLine = mainSeries.createPriceLine({
        price: trgPrc,
        color: '#f59e0b',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        priceLineVisible: false,
        title: 'TRG',
      });
      state.brokerPriceLines.push(trgLine);
    }

    const isAmo =
      String(ord.ordGenTp || '').toUpperCase() === 'AMO' ||
      String(ord.ordSt || ord.stat || '').toLowerCase().includes('after market')
        ? 'YES'
        : 'NO';
    const sym = ord.trdSym || ord.sym || '';

    const cancelOrderAction = async () => {
      if (!orderId) return;
      try {
        await cancelKotakOrder({
          orderNumber: orderId,
          amo: isAmo,
          tradingSymbol: sym,
        });
        removeLocalBracketsForOrder(orderId, sym);
        appendKotakActivity(`Cancelled order ${orderId}`);
        showToast({
          title: 'Order cancelled on',
          symbol: state.symbol,
          side: ord.trnsTp === 'B' ? 'buy' : 'sell',
          sideLabel: `${ord.trnsTp === 'B' ? 'Buy' : 'Sell'} ${qty}`,
          priceText: `at ${Number(ord.prc || ord.trgPrc || 0).toFixed(2)}`,
          type: 'cancelled',
        });
        void refreshKotakData();
      } catch (err) {
        appendKotakActivity(`Cancel failed: ${err.message}`);
        showToast({ title: 'Cancel Failed', message: err.message, type: 'error', duration: 5000 });
      }
    };

    const submitModify = async (nextPrc, nextTrg, nextQty = qty) => {
      if (!orderId) return;
      try {
        appendKotakActivity(
          `Modifying ${orderId} → Qty ${nextQty} · LMT ${nextPrc.toFixed(2)}${nextTrg > 0 ? ` / TRG ${nextTrg.toFixed(2)}` : ''}...`,
        );
        await modifyBrintoKotakOrder({
          orderNumber: orderId,
          exchangeSegment: ord.exSeg || 'nse_fo',
          tradingSymbol: sym,
          transactionType: ord.trnsTp || 'B',
          quantity: String(nextQty),
          product: ord.prod || 'NRML',
          orderType: ord.prcTp || 'L',
          price: String(nextPrc.toFixed(2)),
          validity: ord.vldt || 'DAY',
          instrumentToken: ord.tok || '',
          filledQuantity: String(ord.fldQty ?? 0),
          disclosedQuantity: String(ord.dscQty ?? 0),
          marketProtection: '0',
          dateDays: 'NA',
          triggerPrice: nextTrg > 0 ? String(nextTrg.toFixed(2)) : '0',
          amo: isAmo,
        });
        appendKotakActivity(`Modified order ${orderId}`);
        showToast({
          title: 'Order modified on',
          symbol: state.symbol,
          side: ord.trnsTp === 'B' ? 'buy' : 'sell',
          sideLabel: `${ord.trnsTp === 'B' ? 'Buy' : 'Sell'} ${nextQty}`,
          priceText: `at ${(nextTrg > 0 ? nextTrg : nextPrc).toFixed(2)}`,
          type: 'success',
        });
        void refreshKotakData();
      } catch (err) {
        appendKotakActivity(`Modify failed: ${err.message}`);
        showToast({ title: 'Modify Failed', message: err.message, type: 'error', duration: 5000 });
        void refreshKotakData();
      }
    };

    const ordLotSize = Math.max(1, Number(ord.lotSz ?? ord.brdLtQty ?? state.lotSize) || 1);

    const ordBracket = findLocalBracketForOrder(orderId || sym, sym);
    const ordHasTp = Boolean(ordBracket && !ordBracket.executed && Number(ordBracket.tpPrice) > 0);
    const ordHasSl = Boolean(ordBracket && !ordBracket.executed && Number(ordBracket.slPrice) > 0);

    if (prc > 0) {
      items.push({
        kind: 'order',
        parentId: orderId || sym,
        tradingSymbol: sym,
        hasTp: ordHasTp,
        hasSl: ordHasSl,
        orderType: ord.prcTp || 'L',
        pillTag: trgPrc > 0 ? 'LMT' : ord.prcTp || 'LMT',
        price: prc,
        qty: Number(qty) || 0,
        lotSize: ordLotSize,
        isBuy,
        qtyLabel: `${isBuy ? 'BUY' : 'SELL'} ${qty}`,
        infoLabel: `${trgPrc > 0 ? 'LMT' : ord.prcTp || 'LMT'} @ ${prc.toFixed(2)}`,
        infoColor: '#d1d4dc',
        hoveredClose: false,
        onModify: (newLimitPrice) => submitModify(newLimitPrice, trgPrc, qty),
        onModifyQty: (newQty) => submitModify(prc, trgPrc, newQty),
        onClose: cancelOrderAction,
      });
    }

    if (trgPrc > 0) {
      items.push({
        kind: 'order',
        parentId: orderId || sym,
        tradingSymbol: sym,
        hasTp: ordHasTp,
        hasSl: ordHasSl,
        orderType: ord.prcTp || 'SL',
        pillTag: 'TRG',
        lineColor: '#f59e0b',
        price: trgPrc,
        qty: Number(qty) || 0,
        lotSize: ordLotSize,
        isBuy,
        qtyLabel: `${isBuy ? 'BUY' : 'SELL'} ${qty}`,
        infoLabel: `TRG @ ${trgPrc.toFixed(2)}`,
        infoColor: '#f59e0b',
        hoveredClose: false,
        onModify: (newTriggerPrice) => submitModify(prc > 0 ? prc : newTriggerPrice, newTriggerPrice, qty),
        onModifyQty: (newQty) => submitModify(prc > 0 ? prc : trgPrc, trgPrc, newQty),
        onClose: cancelOrderAction,
      });
    }
  }

  // Render local TP / SL bracket lines for active symbol
  for (const bracket of kotakState.localBrackets) {
    if (bracket.executed) continue;
    if (!isSameChartSymbol(bracket.tradingSymbol)) continue;

    for (const [bKind, bPrice, bColor, bTag] of [
      ['tp', bracket.tpPrice, '#089981', 'TP (Local)'],
      ['sl', bracket.slPrice, '#f59e0b', 'SL (Local)'],
    ]) {
      if (!Number.isFinite(bPrice) || bPrice <= 0) continue;
      items.push({
        kind: 'bracket',
        allowBrackets: false,
        parentId: bracket.parentId,
        tradingSymbol: bracket.tradingSymbol,
        orderType: bKind.toUpperCase(),
        pillTag: bTag,
        lineColor: bColor,
        price: bPrice,
        qty: bracket.qty,
        isBuy: bracket.isBuy,
        qtyLabel: `${bKind.toUpperCase()} ${bracket.qty}`,
        infoLabel: `${bTag} @ ${bPrice.toFixed(2)}`,
        infoColor: bColor,
        hoveredClose: false,
        onModify: (newPrice) => {
          if (bKind === 'tp') bracket.tpPrice = newPrice;
          else bracket.slPrice = newPrice;
          saveLocalBrackets();
          showToast({
            title: `Local ${bKind.toUpperCase()} updated on`,
            symbol: state.symbol,
            side: bracket.isBuy ? 'buy' : 'sell',
            sideLabel: `${bracket.isBuy ? 'Buy' : 'Sell'} ${bracket.qty}`,
            priceText: `at ${newPrice.toFixed(2)}`,
            type: bKind === 'tp' ? 'success' : 'info',
          });
          syncChartTradeOverlays();
        },
        onClose: () => {
          if (bKind === 'tp') bracket.tpPrice = null;
          else bracket.slPrice = null;
          if (!bracket.tpPrice && !bracket.slPrice) {
            kotakState.localBrackets = kotakState.localBrackets.filter(
              (b) => b.parentId !== bracket.parentId,
            );
          }
          saveLocalBrackets();
          syncChartTradeOverlays();
        },
      });
    }
  }

  tradeOverlaysPrimitive.setItems(items);
}

let kotakRefreshPromise = null;
let kotakRefreshQueued = false;
let kotakRefreshTimer = null;

function scheduleRefreshKotakData(delayMs = 250) {
  if (kotakRefreshTimer) clearTimeout(kotakRefreshTimer);
  kotakRefreshTimer = setTimeout(() => {
    kotakRefreshTimer = null;
    void refreshKotakData();
  }, delayMs);
}

async function refreshKotakData() {
  if (!kotakState.envConfigured && (!kotakState.token || !kotakState.sid)) return;
  if (kotakRefreshPromise) {
    kotakRefreshQueued = true;
    return kotakRefreshPromise;
  }
  kotakRefreshPromise = (async () => {
    try {
      const [posRes, ordRes] = await Promise.allSettled([
        fetchKotakPositions(kotakState),
        fetchKotakOrders(kotakState),
      ]);
      if (posRes.status === 'fulfilled') {
        kotakState.positions = posRes.value;
      } else {
        appendKotakActivity(`Positions sync error: ${posRes.reason?.message || posRes.reason}`);
      }
      if (ordRes.status === 'fulfilled') {
        kotakState.orders = ordRes.value;
      } else {
        appendKotakActivity(`Orders sync error: ${ordRes.reason?.message || ordRes.reason}`);
      }
      checkFilledParentOrders();
      renderKotakPositions();
      renderKotakOrders();
      syncChartTradeOverlays();
    } catch (err) {
      appendKotakActivity(`Sync error: ${err.message}`);
    } finally {
      kotakRefreshPromise = null;
      if (kotakRefreshQueued) {
        kotakRefreshQueued = false;
        scheduleRefreshKotakData(150);
      }
    }
  })();
  return kotakRefreshPromise;
}

function connectKotakOrders({ token = '', sid = '', baseUrl = 'https://cis.kotaksecurities.com' }) {
  kotakState.stopStream?.();
  kotakState.token = token || kotakState.envToken || '';
  kotakState.sid = sid || kotakState.envSid || '';
  kotakState.baseUrl = baseUrl;

  kotakState.stopStream = startKotakOrderStream({
    token: kotakState.token,
    sid: kotakState.sid,
    baseUrl,
    onStatus: (status, message) => {
      setKotakOrderStatus(status, message);
      appendKotakActivity(message);
      if (status === 'disconnected') {
        showToast({
          title: 'Kotak WebSocket Disconnected',
          message: message || 'Order stream disconnected',
          type: 'error',
          duration: 5000,
        });
      }
    },
    onOrder: (order) => {
      appendKotakActivity(`Order update: ${order.trdSym || order.nOrdNo || ''} ${order.ordSt || ''}`);
      scheduleRefreshKotakData();
    },
    onPosition: (pos) => {
      appendKotakActivity(`Position update: ${pos.trdSym || ''}`);
      scheduleRefreshKotakData();
    },
    onActivity: (ev) => {
      appendKotakActivity(`${ev.kind}: ${JSON.stringify(ev.data || ev.text).slice(0, 90)}`);
    },
    onError: (msg) => {
      setKotakOrderStatus('error', msg);
      appendKotakActivity(`Error: ${msg}`);
      showToast({
        title: 'Kotak WebSocket Error',
        message: msg || 'Order stream disconnected',
        type: 'error',
        duration: 5000,
      });
    },
  });

  void refreshKotakData();
}

const centerColumn = document.querySelector('.center-column');
const brokerResizer = document.getElementById('broker-resizer');

const savedBrokerH = Number(localStorage.getItem('tv_broker_panel_height'));
if (Number.isFinite(savedBrokerH) && savedBrokerH >= 110) {
  brokerBody.style.height = `${savedBrokerH}px`;
}

if (brokerResizer) {
  brokerResizer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || centerColumn.classList.contains('broker-maximized')) return;
    e.preventDefault();
    if (brokerBody.classList.contains('hidden')) {
      toggleBrokerPanel(true);
    }
    const startY = e.clientY;
    const startH = brokerBody.getBoundingClientRect().height || 235;
    const maxH = Math.max(260, Math.floor(centerColumn.getBoundingClientRect().height * 0.78));
    let lastH = startH;

    brokerResizer.classList.add('dragging');
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev) => {
      const nextH = Math.min(maxH, Math.max(110, startH + (startY - ev.clientY)));
      lastH = Math.round(nextH);
      brokerBody.style.height = `${lastH}px`;
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      brokerResizer.classList.remove('dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      localStorage.setItem('tv_broker_panel_height', String(lastH));
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

function toggleBrokerPanel(forceOpen = null) {
  const shouldOpen = forceOpen !== null ? forceOpen : brokerBody.classList.contains('hidden');
  brokerBody.classList.toggle('hidden', !shouldOpen);
  if (!shouldOpen) {
    centerColumn.classList.remove('broker-maximized');
    brokerMaximizeBtn.classList.remove('active');
  }
  brokerToggleBtn.classList.toggle('open', shouldOpen);
  brokerRightToggleBtn.title = shouldOpen ? 'Close panel' : 'Open panel';
  brokerRightToggleBtn.innerHTML = shouldOpen
    ? '<svg viewBox="0 0 19 12" width="19" height="12" fill="none"><path stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" d="M1 4l8.5 6.5L18 4"/></svg>'
    : '<svg viewBox="0 0 19 12" width="19" height="12" fill="none"><path stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" d="M1 8l8.5-6.5L18 8"/></svg>';
}

brokerToggleBtn.addEventListener('click', () => {
  toggleBrokerPanel();
});

brokerRightToggleBtn.addEventListener('click', () => {
  toggleBrokerPanel();
});

brokerMaximizeBtn.addEventListener('click', () => {
  if (brokerBody.classList.contains('hidden')) {
    toggleBrokerPanel(true);
  }
  const isMax = centerColumn.classList.toggle('broker-maximized');
  brokerMaximizeBtn.classList.toggle('active', isMax);
});

document.querySelectorAll('[data-broker-tab]').forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.brokerTab;
    const wasActive = tab.classList.contains('active');
    document.querySelectorAll('[data-broker-tab]').forEach((t) => {
      t.classList.toggle('active', t === tab);
    });
    document.getElementById('broker-tab-positions').classList.toggle('hidden', target !== 'positions');
    document.getElementById('broker-tab-orders').classList.toggle('hidden', target !== 'orders');
    document.getElementById('broker-tab-activity').classList.toggle('hidden', target !== 'activity');
    document
      .getElementById('broker-tab-candles-activity')
      ?.classList.toggle('hidden', target !== 'candles-activity');
    if (target !== 'orders') {
      document.getElementById('orders-filter-menu')?.classList.add('hidden');
      document.querySelector('.orders-tab-wrap')?.classList.remove('open');
    } else if (!wasActive) {
      document.getElementById('orders-filter-menu')?.classList.add('hidden');
      document.querySelector('.orders-tab-wrap')?.classList.remove('open');
    }
  });
});

const ordersFilterTrigger = document.getElementById('orders-filter-trigger');
const ordersFilterMenu = document.getElementById('orders-filter-menu');
const ordersTabWrap = document.querySelector('.orders-tab-wrap');

if (ordersFilterTrigger && ordersFilterMenu && ordersTabWrap) {
  ordersFilterTrigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const ordersTabBtn = document.getElementById('orders-tab-btn');
    if (ordersTabBtn && !ordersTabBtn.classList.contains('active')) {
      ordersTabBtn.click();
    }
    const isHidden = ordersFilterMenu.classList.toggle('hidden');
    ordersTabWrap.classList.toggle('open', !isHidden);
  });

  ordersFilterMenu.querySelectorAll('[data-order-filter]').forEach((item) => {
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      ordersFilter = item.dataset.orderFilter || 'all';
      ordersFilterMenu.querySelectorAll('[data-order-filter]').forEach((btn) => {
        btn.classList.toggle('active', btn === item);
      });
      ordersFilterMenu.classList.add('hidden');
      ordersTabWrap.classList.remove('open');
      renderKotakOrders();
    });
  });

  document.addEventListener('click', (e) => {
    if (!ordersTabWrap.contains(e.target)) {
      ordersFilterMenu.classList.add('hidden');
      ordersTabWrap.classList.remove('open');
    }
  });
}

async function connectKotakOrdersFromSession() {
  setKotakOrderStatus('connecting', 'Fetching Kotak Neo session...');
  try {
    const data = await fetchBrintoKotakSession();
    const sess = data?.session;
    if (data?.authenticated && sess?.tradeToken && sess?.sid) {
      const cleanBase = String(sess.baseUrl || 'https://cis.kotaksecurities.com')
        .trim()
        .replace(/\/+$/, '');
      if (data.NEO_MARKET_TOKEN) {
        kotakState.marketToken = String(data.NEO_MARKET_TOKEN).trim();
      }
      kotakState.token = sess.tradeToken;
      kotakState.sid = sess.sid;
      kotakState.baseUrl = cleanBase;
      kotakBaseUrlEl.value = cleanBase;
      connectKotakOrders({ token: sess.tradeToken, sid: sess.sid, baseUrl: cleanBase });
      showToast({
        title: 'Kotak Order WS Connecting',
        message: `Session active (${sess.user || 'Kotak'})`,
        type: 'success',
        duration: 3000,
      });
      return;
    }
    setKotakOrderStatus('error', data?.error || 'Kotak Neo session not authenticated');
    openKotakTotpModal('orders', data?.error || 'No active Kotak Neo session found. Enter TOTP to login.');
  } catch (err) {
    setKotakOrderStatus('error', err?.message || 'Failed to fetch Kotak session');
    showToast({
      title: 'Kotak Session Error',
      message: err?.message || 'Failed to fetch session details',
      type: 'error',
      duration: 4000,
    });
  }
}

const kotakDisconnectConfirmTitle = document.getElementById('kotak-disconnect-confirm-title');
const kotakDisconnectConfirmMessage = document.getElementById('kotak-disconnect-confirm-message');
let pendingKotakConfirmAction = null;

function openKotakActionConfirm({ title, message, confirmLabel, onConfirm }) {
  if (kotakDisconnectConfirmTitle) kotakDisconnectConfirmTitle.textContent = title;
  if (kotakDisconnectConfirmMessage) kotakDisconnectConfirmMessage.textContent = message;
  if (kotakDisconnectConfirmBtn) kotakDisconnectConfirmBtn.textContent = confirmLabel;
  pendingKotakConfirmAction = onConfirm;
  kotakDisconnectConfirmModal?.classList.remove('hidden');
}

kotakConnectBtn.addEventListener('click', () => {
  if (kotakState.stopStream) {
    openKotakActionConfirm({
      title: 'Disconnect Kotak Neo Orders?',
      message:
        'This will close the live Order & Position WebSocket stream. Your chart feed will stay connected.',
      confirmLabel: 'Disconnect',
      onConfirm: () => {
        kotakState.stopStream?.();
        kotakState.stopStream = null;
        setKotakOrderStatus('disconnected', 'Disconnected');
      },
    });
    return;
  }
  void connectKotakOrdersFromSession();
});

const closeDisconnectConfirmModal = () => {
  kotakDisconnectConfirmModal?.classList.add('hidden');
  pendingKotakConfirmAction = null;
};

kotakDisconnectConfirmClose?.addEventListener('click', closeDisconnectConfirmModal);
kotakDisconnectCancelBtn?.addEventListener('click', closeDisconnectConfirmModal);
kotakDisconnectConfirmModal?.addEventListener('click', (e) => {
  if (e.target === kotakDisconnectConfirmModal) closeDisconnectConfirmModal();
});
kotakDisconnectConfirmBtn?.addEventListener('click', () => {
  const action = pendingKotakConfirmAction;
  closeDisconnectConfirmModal();
  action?.();
});

if (kotakLogoutBtn) {
  kotakLogoutBtn.addEventListener('click', () => {
    openKotakActionConfirm({
      title: 'Logout Kotak Neo Orders?',
      message:
        'This will disconnect the Order WebSocket and clear your Kotak Neo order session, positions, and orders. Your chart feed will stay connected.',
      confirmLabel: 'Logout',
      onConfirm: () => {
        kotakState.stopStream?.();
        kotakState.stopStream = null;
        kotakState.token = '';
        kotakState.sid = '';
        kotakState.envConfigured = false;
        kotakState.positions = [];
        kotakState.orders = [];
        renderKotakPositions();
        renderKotakOrders();
        syncChartTradeOverlays();
        setKotakOrderStatus('disconnected', 'Logged out');
        showToast({
          title: 'Kotak Neo Orders',
          message: 'Logged out from Kotak Order session',
          type: 'info',
          duration: 2500,
        });
      },
    });
  });
}

const tradeBrokerWrap = document.getElementById('trade-broker-wrap');
const tradeBrokerBtn = document.getElementById('trade-broker-btn');
const tradeProfileBtn = document.getElementById('trade-profile-btn');
const tradeBrokerLogo = document.getElementById('trade-broker-logo');
const tradeBrokerLabel = document.getElementById('trade-broker-label');
const tradeBrokerModal = document.getElementById('trade-broker-modal');
const tradeBrokerClose = document.getElementById('trade-broker-close');
const hubKotakBtn = document.getElementById('hub-kotak-btn');
const hubFyersBtn = document.getElementById('hub-fyers-btn');
const hubFyers2Btn = document.getElementById('hub-fyers2-btn');

const BROKER_LOGOS = {
  kotak: 'https://static.tradingview.com/static/bundles/kotak.652959054e1f56c72b72.svg',
  fyers: 'https://static.tradingview.com/static/bundles/fyers.3815636937428eb291a0.svg',
};

function updateTradePillUI() {
  if (!tradeBrokerWrap || !tradeBrokerLogo) return;
  const active = state.feedSource === 'fyers' ? 'fyers' : 'kotak';
  tradeBrokerWrap.classList.add('connected');
  tradeBrokerLogo.src = BROKER_LOGOS[active];
  tradeBrokerLogo.alt = active === 'kotak' ? 'Kotak Neo' : 'FYERS';
  tradeBrokerLogo.classList.remove('hidden');
  if (tradeBrokerLabel) {
    if (active === 'kotak') {
      tradeBrokerLabel.textContent = kotakState.user || 'Kotak Neo';
    } else {
      tradeBrokerLabel.textContent = state.fyersAppId || 'FYERS';
    }
  }
}

const brokerProfilePopover = document.getElementById('broker-profile-popover');
const brokerProfileAvatar = document.getElementById('broker-profile-avatar');
const brokerProfileTitle = document.getElementById('broker-profile-title');
const brokerProfileSubtitle = document.getElementById('broker-profile-subtitle');
const brokerProfileContent = document.getElementById('broker-profile-content');

function closeBrokerProfilePopover() {
  brokerProfilePopover?.classList.add('hidden');
  tradeBrokerWrap?.classList.remove('open');
}

function positionBrokerProfilePopover() {
  if (!brokerProfilePopover || !tradeBrokerWrap) return;
  const rect = tradeBrokerWrap.getBoundingClientRect();
  brokerProfilePopover.style.top = `${Math.round(rect.bottom + 6)}px`;
  brokerProfilePopover.style.right = `${Math.max(12, Math.round(window.innerWidth - rect.right))}px`;
}

document.addEventListener('click', (e) => {
  if (!brokerProfilePopover || brokerProfilePopover.classList.contains('hidden')) return;
  if (!brokerProfilePopover.contains(e.target) && !tradeProfileBtn?.contains(e.target)) {
    closeBrokerProfilePopover();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeBrokerProfilePopover();
});

function renderProfileRows(rows) {
  if (!brokerProfileContent) return;
  brokerProfileContent.innerHTML = rows
    .map(
      ([label, value]) => `
        <div class="broker-profile-item">
          <div class="broker-profile-item-label">${label}</div>
          <div class="broker-profile-item-value">${value ?? '—'}</div>
        </div>
      `,
    )
    .join('');
}

tradeProfileBtn?.addEventListener('click', async (e) => {
  e.stopPropagation();
  if (brokerProfilePopover && !brokerProfilePopover.classList.contains('hidden')) {
    closeBrokerProfilePopover();
    return;
  }

  const active = state.feedSource === 'fyers' ? 'fyers' : 'kotak';
  if (brokerProfileAvatar) brokerProfileAvatar.src = BROKER_LOGOS[active];
  if (brokerProfileTitle) brokerProfileTitle.textContent = active === 'fyers' ? 'FYERS Profile' : 'Kotak Neo Session';
  if (brokerProfileSubtitle) {
    brokerProfileSubtitle.textContent =
      active === 'fyers' ? state.fyersAppId || 'ALDOPB3HR2-100' : kotakState.user || 'Kotak Neo';
  }
  if (brokerProfileContent) {
    brokerProfileContent.innerHTML = '<div class="panel-empty" style="grid-column: 1 / -1;">Loading profile...</div>';
  }
  positionBrokerProfilePopover();
  brokerProfilePopover?.classList.remove('hidden');
  tradeBrokerWrap?.classList.add('open');

  if (active === 'fyers') {
    try {
      const p = await fetchFyersProfile(state.auth || state.envAuth);
      if (brokerProfileAvatar && p.image) brokerProfileAvatar.src = p.image;
      if (brokerProfileTitle) brokerProfileTitle.textContent = p.name || p.display_name || 'FYERS Profile';
      if (brokerProfileSubtitle) {
        brokerProfileSubtitle.textContent = `${p.fy_id || '—'} · ${state.fyersAppId || ''}`.replace(/ · $/, '');
      }
      renderProfileRows([
        ['FYERS ID', p.fy_id || '—'],
        ['Display Name', p.display_name || '—'],
        ['Email', p.email_id || '—'],
        ['Mobile', p.mobile_number || '—'],
        ['PAN', p.PAN || '—'],
        ['TOTP', p.totp ? 'Enabled' : 'Disabled'],
        ['DDPI', p.ddpi_enabled ? 'Enabled' : 'Disabled'],
        ['MTF', p.mtf_enabled ? 'Enabled' : 'Disabled'],
        ['Prime', p.is_prime ? 'Yes' : 'No'],
        ['Pwd Expiry', p.pwd_to_expire != null ? `${p.pwd_to_expire} days` : '—'],
        ['PIN Changed', p.pin_change_date || '—'],
        ['Pwd Changed', p.pwd_change_date || '—'],
      ]);
    } catch (err) {
      if (brokerProfileContent) {
        brokerProfileContent.innerHTML = `<div class="status-banner error" style="grid-column: 1 / -1;">${err?.message || 'Failed to load FYERS profile'}</div>`;
      }
    }
    return;
  }

  renderProfileRows([
    ['User ID', kotakState.user || '—'],
    ['Status', kotakState.chartToken ? 'Authenticated' : 'Not connected'],
    ['Chart SID', kotakState.chartSid || '—'],
    ['Base URL', kotakState.chartBaseUrl || '—'],
    ['Feed URL', kotakState.feedUrl || '—'],
    [
      'Market Token',
      kotakState.marketToken ? `${kotakState.marketToken.slice(0, 6)}••••${kotakState.marketToken.slice(-4)}` : '—',
    ],
  ]);
});

if (tradeBrokerBtn && tradeBrokerModal) {
  tradeBrokerBtn.addEventListener('click', () => {
    closeBrokerProfilePopover();
    tradeBrokerModal.classList.remove('hidden');
  });

  tradeBrokerClose?.addEventListener('click', () => {
    tradeBrokerModal.classList.add('hidden');
  });
  tradeBrokerModal.addEventListener('click', (e) => {
    if (e.target === tradeBrokerModal) tradeBrokerModal.classList.add('hidden');
  });
  hubKotakBtn?.addEventListener('click', async () => {
    tradeBrokerModal.classList.add('hidden');
    try {
      const data = await fetchBrintoKotakSession();
      const sess = data?.session;
      if (data?.authenticated && sess?.tradeToken && sess?.sid) {
        const cleanBase = String(sess.baseUrl || 'https://cis.kotaksecurities.com')
          .trim()
          .replace(/\/+$/, '');
        if (data.NEO_MARKET_TOKEN) {
          kotakState.marketToken = String(data.NEO_MARKET_TOKEN).trim();
        }
        kotakState.chartToken = sess.tradeToken;
        kotakState.chartSid = sess.sid;
        kotakState.chartBaseUrl = cleanBase;
        kotakState.feedUrl = sess.feedUrl || '';
        kotakState.user = sess.user || '';
        state.feedSource = 'kotak';
        localStorage.setItem('tv_feed_source', 'kotak');
        updateTradePillUI();
        switchChartSymbol(state.symbol);
        showToast({
          title: 'Kotak Neo Chart Connected',
          message: `Chart feed active (${sess.user || 'Kotak'})`,
          type: 'success',
          duration: 3000,
        });
        return;
      }
      setKotakOrderStatus('error', data?.error || 'Kotak Neo session not authenticated');
      openKotakTotpModal('chart', data?.error || 'No active Kotak Neo session found. Enter TOTP to login.');
      return;
    } catch (err) {
      setKotakOrderStatus('error', err?.message || 'Failed to load Kotak session');
    }
    kotakModal.classList.remove('hidden');
  });
  async function connectFyersByAppId(targetAppId) {
    tradeBrokerModal.classList.add('hidden');
    localStorage.setItem('tv_fyers_app_id', targetAppId);
    try {
      const data = await fetchBrintoFyersSession(targetAppId);
      if (data?.authenticated && data?.accessToken) {
        const auth = buildFyersAuth(data.appId || targetAppId, data.accessToken);
        if (fyersAppIdEl) fyersAppIdEl.value = data.appId || targetAppId;
        if (fyersTokenEl) fyersTokenEl.value = data.accessToken;
        state.envConfigured = true;
        state.envAuth = auth;
        state.auth = auth;
        state.fyersAppId = data.appId || targetAppId;
        state.feedSource = 'fyers';
        localStorage.setItem('tv_feed_source', 'fyers');
        updateTradePillUI();
        startFyersConnection({ auth, symbol: state.symbol });
        showToast({
          title: 'FYERS Chart Connected',
          message: `Chart feed active (${data.appId || targetAppId})`,
          type: 'success',
          duration: 3000,
        });
        return;
      }
      if (fyersLoginConfirmMsg) {
        fyersLoginConfirmMsg.textContent = data?.error
          ? `${data.error}. Open FYERS login in a new tab?`
          : `No active FYERS session found for ${targetAppId}. Open FYERS login in a new tab?`;
      }
      await openFyersLoginTab({ force: true, appId: targetAppId });
      setFyersStatus('error', 'FYERS login required');
      return;
    } catch (err) {
      setFyersStatus('error', err?.message || 'Failed to load FYERS session');
      showToast({
        title: 'FYERS Auth Error',
        message: err?.message || `Failed to connect ${targetAppId}`,
        type: 'error',
        duration: 4000,
      });
    }
  }

  hubFyersBtn?.addEventListener('click', () => {
    void connectFyersByAppId(DEFAULT_FYERS_APP_ID);
  });
  hubFyers2Btn?.addEventListener('click', () => {
    void connectFyersByAppId(SECONDARY_FYERS_APP_ID);
  });
  tradeBrokerModal.querySelectorAll('[data-practice]').forEach((card) => {
    card.addEventListener('click', () => {
      tradeBrokerModal.classList.add('hidden');
      showToast({
        title: card.dataset.practice === 'paper' ? 'Paper Trading' : 'Replay Trading',
        message: 'Simulator coming soon.',
        type: 'info',
        duration: 2500,
      });
    });
  });

  updateTradePillUI();
}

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
  toggleBrokerPanel(true);
});

function hideAppLoader() {
  const loader = document.getElementById('app-loader');
  if (!loader || loader.classList.contains('fade-out')) return;
  loader.classList.add('fade-out');
  setTimeout(() => loader.remove(), 320);
}

async function initApp() {
  try {
    const savedTheme = localStorage.getItem('tv_theme');
    if (savedTheme === 'light' || savedTheme === 'dark') {
      applyTheme(savedTheme);
    }
    resetChartSeries();
    applyChartColorSettings(false);

    const kData = await fetchBrintoKotakSession().catch(() => null);
    const kSess = kData?.session;
    const hasKotakSession = Boolean(kData?.authenticated && kSess?.tradeToken && kSess?.sid);
    const cleanKotakBase = hasKotakSession
      ? String(kSess.baseUrl || 'https://cis.kotaksecurities.com')
          .trim()
          .replace(/\/+$/, '')
      : '';

    if (hasKotakSession) {
      if (kData.NEO_MARKET_TOKEN) {
        kotakState.marketToken = String(kData.NEO_MARKET_TOKEN).trim();
      }
      kotakState.token = kSess.tradeToken;
      kotakState.sid = kSess.sid;
      kotakState.baseUrl = cleanKotakBase;
      kotakState.user = kSess.user || '';
      if (kotakBaseUrlEl) kotakBaseUrlEl.value = cleanKotakBase;
      connectKotakOrders({
        token: kSess.tradeToken,
        sid: kSess.sid,
        baseUrl: cleanKotakBase,
      });
    }

    if (state.feedSource === 'kotak') {
      if (hasKotakSession) {
        kotakState.chartToken = kSess.tradeToken;
        kotakState.chartSid = kSess.sid;
        kotakState.chartBaseUrl = cleanKotakBase;
        kotakState.feedUrl = kSess.feedUrl || '';
      }
    } else {
      const savedFyersAppId = localStorage.getItem('tv_fyers_app_id') || DEFAULT_FYERS_APP_ID;
      const fyersSess = await fetchBrintoFyersSession(savedFyersAppId).catch(() => null);
      if (fyersSess?.authenticated && fyersSess?.accessToken) {
        const fyersAuth = buildFyersAuth(fyersSess.appId || savedFyersAppId, fyersSess.accessToken);
        state.envConfigured = true;
        state.envAuth = fyersAuth;
        state.auth = fyersAuth;
        state.fyersAppId = fyersSess.appId || savedFyersAppId;
        if (fyersAppIdEl) fyersAppIdEl.value = fyersSess.appId || savedFyersAppId;
        if (fyersTokenEl) fyersTokenEl.value = fyersSess.accessToken;
      } else {
        if (fyersLoginConfirmMsg && fyersSess?.error) {
          fyersLoginConfirmMsg.textContent = `${fyersSess.error}. Open FYERS login in a new tab?`;
        }
        void openFyersLoginTab({ force: true, appId: savedFyersAppId }).catch(() => {});
      }
    }

    updateSymbolPillLabel(state.symbol);
    void syncLotSizeForSymbol(state.symbol);

    if (canStartActiveFeed()) {
      startFyersConnection({
        auth: state.auth || '',
        symbol: state.symbol,
      });
    } else {
      setFyersStatus('disconnected', 'Connect via FYERS or Kotak Neo');
    }
    updateTradePillUI();
  } finally {
    hideAppLoader();
  }
}

const fyersLoginConfirmModal = document.getElementById('fyers-login-confirm-modal');
const fyersLoginConfirmClose = document.getElementById('fyers-login-confirm-close');
const fyersLoginCancelBtn = document.getElementById('fyers-login-cancel-btn');
const fyersLoginConfirmBtn = document.getElementById('fyers-login-confirm-btn');
const fyersLoginConfirmMsg = document.getElementById('fyers-login-confirm-msg');
let pendingFyersLoginUrl = '';
let pendingFyersAppId = DEFAULT_FYERS_APP_ID;
let fyersLoginModalStep = 'open';

function closeFyersLoginConfirmModal() {
  pendingFyersLoginUrl = '';
  fyersLoginModalStep = 'open';
  if (fyersLoginConfirmBtn) {
    fyersLoginConfirmBtn.disabled = false;
    fyersLoginConfirmBtn.textContent = 'Open FYERS Login';
  }
  if (fyersLoginConfirmMsg) {
    fyersLoginConfirmMsg.className = 'status-banner neutral';
  }
  fyersLoginConfirmModal?.classList.add('hidden');
}

setFyersLoginConfirmHandler((loginUrl, appId = DEFAULT_FYERS_APP_ID) => {
  pendingFyersLoginUrl = loginUrl;
  pendingFyersAppId = appId || DEFAULT_FYERS_APP_ID;
  fyersLoginModalStep = 'open';
  if (fyersLoginConfirmBtn) {
    fyersLoginConfirmBtn.disabled = false;
    fyersLoginConfirmBtn.textContent = 'Open FYERS Login';
  }
  if (fyersLoginConfirmMsg) {
    fyersLoginConfirmMsg.className = 'status-banner neutral';
  }
  fyersLoginConfirmModal?.classList.remove('hidden');
});

fyersLoginConfirmClose?.addEventListener('click', closeFyersLoginConfirmModal);
fyersLoginCancelBtn?.addEventListener('click', closeFyersLoginConfirmModal);
fyersLoginConfirmModal?.addEventListener('click', (e) => {
  if (e.target === fyersLoginConfirmModal) closeFyersLoginConfirmModal();
});
fyersLoginConfirmBtn?.addEventListener('click', async () => {
  if (fyersLoginModalStep === 'open') {
    const url = pendingFyersLoginUrl;
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    fyersLoginModalStep = 'connect';
    fyersLoginConfirmBtn.textContent = 'Connect';
    if (fyersLoginConfirmMsg) {
      fyersLoginConfirmMsg.className = 'status-banner connecting';
      fyersLoginConfirmMsg.textContent = 'Complete FYERS login in the new tab, then click Connect.';
    }
    return;
  }

  fyersLoginConfirmBtn.disabled = true;
  if (fyersLoginConfirmMsg) {
    fyersLoginConfirmMsg.className = 'status-banner connecting';
    fyersLoginConfirmMsg.textContent = 'Checking FYERS session...';
  }
  try {
    const data = await fetchBrintoFyersSession(pendingFyersAppId);
    if (data?.authenticated && data?.accessToken) {
      const auth = buildFyersAuth(data.appId || pendingFyersAppId, data.accessToken);
      if (fyersAppIdEl) fyersAppIdEl.value = data.appId || pendingFyersAppId;
      if (fyersTokenEl) fyersTokenEl.value = data.accessToken;
      state.envConfigured = true;
      state.envAuth = auth;
      state.auth = auth;
      state.fyersAppId = data.appId || pendingFyersAppId;
      state.feedSource = 'fyers';
      localStorage.setItem('tv_feed_source', 'fyers');
      updateTradePillUI();
      closeFyersLoginConfirmModal();
      startFyersConnection({ auth, symbol: state.symbol });
      showToast({
        title: 'FYERS Chart Connected',
        message: `Chart feed active (${data.appId || 'FYERS'})`,
        type: 'success',
        duration: 3000,
      });
      return;
    }
    if (fyersLoginConfirmMsg) {
      fyersLoginConfirmMsg.className = 'status-banner error';
      fyersLoginConfirmMsg.textContent =
        data?.error || 'FYERS session not active yet. Complete login in the new tab and click Connect.';
    }
  } catch (err) {
    if (fyersLoginConfirmMsg) {
      fyersLoginConfirmMsg.className = 'status-banner error';
      fyersLoginConfirmMsg.textContent = err?.message || 'Failed to verify FYERS session.';
    }
  } finally {
    fyersLoginConfirmBtn.disabled = false;
  }
});

const kotakTotpModal = document.getElementById('kotak-totp-modal');
const kotakTotpClose = document.getElementById('kotak-totp-close');
const kotakTotpCancelBtn = document.getElementById('kotak-totp-cancel-btn');
const kotakTotpForm = document.getElementById('kotak-totp-form');
const kotakTotpInput = document.getElementById('kotak-totp-input');
const kotakTotpStatus = document.getElementById('kotak-totp-status');
const kotakTotpSubmitBtn = document.getElementById('kotak-totp-submit-btn');
let pendingKotakTotpTarget = 'chart';

function openKotakTotpModal(target = 'chart', message = 'No active Kotak Neo session found. Enter TOTP to login.') {
  pendingKotakTotpTarget = target;
  if (kotakTotpStatus) {
    kotakTotpStatus.className = 'status-banner neutral';
    kotakTotpStatus.textContent = message;
  }
  if (kotakTotpInput) kotakTotpInput.value = '';
  kotakTotpModal?.classList.remove('hidden');
  setTimeout(() => kotakTotpInput?.focus(), 20);
}

function closeKotakTotpModal() {
  kotakTotpModal?.classList.add('hidden');
}

kotakTotpClose?.addEventListener('click', closeKotakTotpModal);
kotakTotpCancelBtn?.addEventListener('click', closeKotakTotpModal);
kotakTotpModal?.addEventListener('click', (e) => {
  if (e.target === kotakTotpModal) closeKotakTotpModal();
});

kotakTotpForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const totp = (kotakTotpInput?.value || '').trim();
  if (!/^\d{6}$/.test(totp)) {
    if (kotakTotpStatus) {
      kotakTotpStatus.className = 'status-banner error';
      kotakTotpStatus.textContent = 'Please enter a valid 6-digit TOTP.';
    }
    return;
  }

  if (kotakTotpSubmitBtn) kotakTotpSubmitBtn.disabled = true;
  if (kotakTotpStatus) {
    kotakTotpStatus.className = 'status-banner connecting';
    kotakTotpStatus.textContent = 'Logging in to Kotak Neo...';
  }

  try {
    await loginBrintoKotakWithTotp(totp);
    if (kotakTotpStatus) {
      kotakTotpStatus.textContent = 'Fetching Kotak Neo session details...';
    }
    const data = await fetchBrintoKotakSession();
    const sess = data?.session;
    if (!data?.authenticated || !sess?.tradeToken || !sess?.sid) {
      throw new Error(data?.error || 'Kotak Neo session still not active after login');
    }

    const cleanBase = String(sess.baseUrl || 'https://cis.kotaksecurities.com')
      .trim()
      .replace(/\/+$/, '');

    if (data.NEO_MARKET_TOKEN) {
      kotakState.marketToken = String(data.NEO_MARKET_TOKEN).trim();
    }

    closeKotakTotpModal();
    if (pendingKotakTotpTarget === 'orders') {
      kotakState.token = sess.tradeToken;
      kotakState.sid = sess.sid;
      kotakState.baseUrl = cleanBase;
      kotakBaseUrlEl.value = cleanBase;
      connectKotakOrders({ token: sess.tradeToken, sid: sess.sid, baseUrl: cleanBase });
      showToast({
        title: 'Kotak Order WS Connecting',
        message: `Session active (${sess.user || 'Kotak'})`,
        type: 'success',
        duration: 3000,
      });
    } else {
      kotakState.chartToken = sess.tradeToken;
      kotakState.chartSid = sess.sid;
      kotakState.chartBaseUrl = cleanBase;
      kotakState.feedUrl = sess.feedUrl || '';
      kotakState.user = sess.user || '';
      state.feedSource = 'kotak';
      localStorage.setItem('tv_feed_source', 'kotak');
      updateTradePillUI();
      switchChartSymbol(state.symbol);
      showToast({
        title: 'Kotak Neo Chart Connected',
        message: `Chart feed active (${sess.user || 'Kotak'})`,
        type: 'success',
        duration: 3000,
      });
    }
  } catch (err) {
    if (kotakTotpStatus) {
      kotakTotpStatus.className = 'status-banner error';
      kotakTotpStatus.textContent = err?.message || 'Kotak Neo TOTP login failed';
    }
  } finally {
    if (kotakTotpSubmitBtn) kotakTotpSubmitBtn.disabled = false;
  }
});

const chartSettingsBtn = document.getElementById('chart-settings-btn');
const chartSettingsModal = document.getElementById('chart-settings-modal');
const chartSettingsClose = document.getElementById('chart-settings-close');
const chartSettingsDone = document.getElementById('chart-settings-done');
const chartSettingsReset = document.getElementById('chart-settings-reset');
const chartPresetGrid = document.getElementById('chart-preset-grid');
const csUpColorEl = document.getElementById('cs-up-color');
const csDownColorEl = document.getElementById('cs-down-color');
const csBgColorEl = document.getElementById('cs-bg-color');
const csGridColorEl = document.getElementById('cs-grid-color');

function syncChartSettingsModalUI() {
  if (csUpColorEl) csUpColorEl.value = chartColorSettings.upColor;
  if (csDownColorEl) csDownColorEl.value = chartColorSettings.downColor;
  if (csBgColorEl) csBgColorEl.value = chartColorSettings.background;
  if (csGridColorEl) csGridColorEl.value = chartColorSettings.gridColor;
  chartPresetGrid?.querySelectorAll('.chart-preset-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === chartColorSettings.preset);
  });
}

chartSettingsBtn?.addEventListener('click', () => {
  syncChartSettingsModalUI();
  chartSettingsModal?.classList.remove('hidden');
});

const closeChartSettingsModal = () => chartSettingsModal?.classList.add('hidden');
chartSettingsClose?.addEventListener('click', closeChartSettingsModal);
chartSettingsDone?.addEventListener('click', closeChartSettingsModal);
chartSettingsModal?.addEventListener('click', (e) => {
  if (e.target === chartSettingsModal) closeChartSettingsModal();
});

chartPresetGrid?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-preset]');
  if (!btn) return;
  const presetKey = btn.dataset.preset;
  const preset = CHART_COLOR_PRESETS[presetKey];
  if (!preset) return;
  chartColorSettings = { ...preset };
  syncChartSettingsModalUI();
  applyChartColorSettings(true);
});

const onCustomColorInput = () => {
  chartColorSettings = {
    preset: 'custom',
    upColor: csUpColorEl?.value || '#089981',
    downColor: csDownColorEl?.value || '#f23645',
    background: csBgColorEl?.value || '#0f1012',
    gridColor: csGridColorEl?.value || '#1f2228',
  };
  syncChartSettingsModalUI();
  applyChartColorSettings(true);
};

csUpColorEl?.addEventListener('input', onCustomColorInput);
csDownColorEl?.addEventListener('input', onCustomColorInput);
csBgColorEl?.addEventListener('input', onCustomColorInput);
csGridColorEl?.addEventListener('input', onCustomColorInput);

chartSettingsReset?.addEventListener('click', () => {
  chartColorSettings = { ...CHART_COLOR_PRESETS.default };
  syncChartSettingsModalUI();
  applyChartColorSettings(true);
});

/* Windows 11 Style 6-Digit Lock Screen */
const LOCK_UNLOCKED_SESSION_KEY = 'tv_lock_unlocked';

const winLockScreenEl = document.getElementById('win-lock-screen');
const winLockLoaderEl = document.getElementById('win-lock-loader');
const winLockTimeEl = document.getElementById('win-lock-time');
const winLockDateEl = document.getElementById('win-lock-date');
const winLockSubtitleEl = document.getElementById('win-lock-subtitle');
const winPinBoxEl = document.getElementById('win-pin-box');
const winPinInputEl = document.getElementById('win-pin-input');
const winPinEyeBtn = document.getElementById('win-pin-eye-btn');
const winPinSubmitBtn = document.getElementById('win-pin-submit-btn');
const winLockErrorEl = document.getElementById('win-lock-error');
const winChangePinBtn = document.getElementById('win-change-pin-btn');
const lockScreenBtn = document.getElementById('lock-screen-btn');

let lockMode = 'unlock'; // 'unlock' | 'verify-old' | 'set-new'
let pendingCurrentPin = '';
let isValidatingPin = false;

function updateWinLockClock() {
  if (!winLockTimeEl || !winLockDateEl) return;
  const now = new Date();
  winLockTimeEl.textContent = now.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  winLockDateEl.textContent = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function setLockMode(mode) {
  lockMode = mode;
  if (winLockErrorEl) {
    winLockErrorEl.style.color = '';
    winLockErrorEl.textContent = '';
  }
  if (winPinInputEl) winPinInputEl.value = '';
  if (mode === 'unlock') {
    pendingCurrentPin = '';
    if (winLockSubtitleEl) winLockSubtitleEl.textContent = 'Enter 6-digit PIN to unlock';
    if (winChangePinBtn) winChangePinBtn.textContent = 'Change PIN';
  } else if (mode === 'verify-old') {
    pendingCurrentPin = '';
    if (winLockSubtitleEl) winLockSubtitleEl.textContent = 'Enter current 6-digit PIN';
    if (winChangePinBtn) winChangePinBtn.textContent = 'Back to Unlock';
  } else if (mode === 'set-new') {
    if (winLockSubtitleEl) winLockSubtitleEl.textContent = 'Enter new 6-digit PIN';
    if (winChangePinBtn) winChangePinBtn.textContent = 'Cancel';
  }
}

function openWinLockScreen({ immediate = false } = {}) {
  if (!winLockScreenEl) return;
  sessionStorage.removeItem(LOCK_UNLOCKED_SESSION_KEY);
  lockScreenBtn?.classList.add('is-locked');
  setLockMode('unlock');
  updateWinLockClock();
  const show = () => {
    document.documentElement.classList.remove('tv-unlocked-boot');
    winLockScreenEl.classList.remove('hidden');
    requestAnimationFrame(() => winPinInputEl?.focus());
  };
  if (immediate) {
    show();
  } else {
    setTimeout(show, 150);
  }
}

function triggerPinError(msg) {
  if (winLockErrorEl) {
    winLockErrorEl.style.color = '';
    winLockErrorEl.textContent = msg;
  }
  if (winPinInputEl) {
    winPinInputEl.value = '';
    winPinInputEl.focus();
  }
  if (winPinBoxEl) {
    winPinBoxEl.classList.remove('shake');
    void winPinBoxEl.offsetWidth;
    winPinBoxEl.classList.add('shake');
  }
}

async function validatePasscodeApi(passcode) {
  const res = await fetch('/api/auth/validate-passcode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok && Boolean(data?.valid), error: data?.error };
}

async function submitWinPin() {
  if (isValidatingPin) return;
  const val = (winPinInputEl?.value || '').replace(/\D/g, '');
  if (val.length !== 6) {
    triggerPinError('Please enter a 6-digit passcode.');
    return;
  }

  isValidatingPin = true;
  if (winPinInputEl) winPinInputEl.disabled = true;
  if (winPinSubmitBtn) winPinSubmitBtn.disabled = true;

  try {
    if (lockMode === 'verify-old') {
      const result = await validatePasscodeApi(val);
      if (result.ok) {
        pendingCurrentPin = val;
        setLockMode('set-new');
      } else {
        triggerPinError(result.error || 'Current PIN is incorrect. Try again.');
      }
      return;
    }

    if (lockMode === 'set-new') {
      const res = await fetch('/api/auth/change-passcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPasscode: pendingCurrentPin, newPasscode: val }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        setLockMode('unlock');
        if (winLockErrorEl) {
          winLockErrorEl.style.color = '#86efac';
          winLockErrorEl.textContent = '6-digit PIN updated. Enter PIN to unlock.';
        }
      } else {
        triggerPinError(data?.error || 'Failed to update PIN.');
      }
      return;
    }

    const result = await validatePasscodeApi(val);
    if (result.ok) {
      sessionStorage.setItem(LOCK_UNLOCKED_SESSION_KEY, '1');
      document.getElementById('app-loader')?.classList.remove('fade-out');
      document.documentElement.classList.add('tv-unlocked-boot');
      lockScreenBtn?.classList.remove('is-locked');
      winLockScreenEl?.classList.add('hidden');
      if (winPinInputEl) winPinInputEl.value = '';
      if (winLockErrorEl) {
        winLockErrorEl.style.color = '';
        winLockErrorEl.textContent = '';
      }
      ensureAppInitialized();
      requestAnimationFrame(() => {
        chart.resize(chartContainer.clientWidth, chartContainer.clientHeight);
      });
    } else {
      triggerPinError(result.error || 'The PIN is incorrect. Try again.');
    }
  } catch {
    triggerPinError('Passcode validation failed. Try again.');
  } finally {
    isValidatingPin = false;
    if (winPinInputEl) winPinInputEl.disabled = false;
    if (winPinSubmitBtn) winPinSubmitBtn.disabled = false;
    if (!winLockScreenEl?.classList.contains('hidden')) {
      winPinInputEl?.focus();
    }
  }
}

winPinInputEl?.addEventListener('input', () => {
  const cleaned = winPinInputEl.value.replace(/\D/g, '').slice(0, 6);
  if (winPinInputEl.value !== cleaned) {
    winPinInputEl.value = cleaned;
  }
  if (winLockErrorEl && winLockErrorEl.textContent) {
    winLockErrorEl.style.color = '';
    winLockErrorEl.textContent = '';
  }
  if (cleaned.length === 6) {
    void submitWinPin();
  }
});

winPinInputEl?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    void submitWinPin();
  }
});

winPinSubmitBtn?.addEventListener('click', () => {
  void submitWinPin();
});

winPinEyeBtn?.addEventListener('click', () => {
  if (!winPinInputEl) return;
  winPinInputEl.type = winPinInputEl.type === 'password' ? 'text' : 'password';
  winPinInputEl.focus();
});

winChangePinBtn?.addEventListener('click', () => {
  if (lockMode === 'unlock') {
    setLockMode('verify-old');
  } else {
    setLockMode('unlock');
  }
  winPinInputEl?.focus();
});

lockScreenBtn?.addEventListener('click', openWinLockScreen);

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l' && !e.target?.matches('input, textarea')) {
    e.preventDefault();
    openWinLockScreen();
    return;
  }
  if (
    e.key.toLowerCase() === 'f' &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.shiftKey &&
    (!e.target?.matches('input, textarea, select, [contenteditable]') || e.target === winPinInputEl)
  ) {
    e.preventDefault();
    toggleFullscreen();
  }
});

let appInitialized = false;
function ensureAppInitialized() {
  if (appInitialized) return;
  appInitialized = true;
  void initApp();
}

updateWinLockClock();
setInterval(updateWinLockClock, 1000);
if (sessionStorage.getItem(LOCK_UNLOCKED_SESSION_KEY) === '1') {
  winLockLoaderEl?.classList.add('fade-out');
  winLockScreenEl?.classList.add('hidden');
  ensureAppInitialized();
} else {
  openWinLockScreen({ immediate: true });
  setTimeout(() => {
    winLockLoaderEl?.classList.add('fade-out');
    requestAnimationFrame(() => winPinInputEl?.focus());
  }, 320);
}
