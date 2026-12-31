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
  createChart,
} from 'lightweight-charts';
import { TIMEFRAME_SECONDS, calculateEMA, calculateSMA } from './data.js';
import {
  FYERS_PRESETS,
  applyTickToBars,
  buildFyersAuth,
  startFyersFeed,
} from './fyers-feed.js';

const THEMES = {
  dark: {
    background: '#131722',
    textColor: '#d1d4dc',
    gridColor: 'rgba(42, 46, 57, 0.55)',
    borderColor: '#2a2e39',
    crosshairLabel: '#363a45',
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
  showVolume: true,
  showSma: true,
  showEma: false,
  isLive: true,
  symbol: 'MCX:CRUDEOIL27JANFUT',
  auth: '',
  envConfigured: false,
  stopFeed: null,
  bars: [],
};

const chartContainer = document.getElementById('chart-container');
const symbolSelect = document.getElementById('symbol-select');
const lastPriceEl = document.getElementById('last-price');
const priceChangeEl = document.getElementById('price-change');
const legendSymbolEl = document.getElementById('legend-symbol');
const legendOEl = document.getElementById('legend-o');
const legendHEl = document.getElementById('legend-h');
const legendLEl = document.getElementById('legend-l');
const legendCEl = document.getElementById('legend-c');
const legendVEl = document.getElementById('legend-v');
const priceCountdownEl = document.getElementById('price-countdown');
const pillPriceEl = document.getElementById('pill-price');
const pillCountdownEl = document.getElementById('pill-countdown');
const hoverPlusBtn = document.getElementById('hover-plus-btn');

const toggleVolBtn = document.getElementById('toggle-volume');
const toggleSmaBtn = document.getElementById('toggle-sma');
const toggleEmaBtn = document.getElementById('toggle-ema');
const toggleLiveBtn = document.getElementById('toggle-live');
const liveLabelEl = document.getElementById('live-label');
const fitBtn = document.getElementById('fit-btn');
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

const chart = createChart(chartContainer, {
  layout: {
    background: { type: ColorType.Solid, color: THEMES.dark.background },
    textColor: THEMES.dark.textColor,
    fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  grid: {
    vertLines: { color: THEMES.dark.gridColor },
    horzLines: { color: THEMES.dark.gridColor },
  },
  crosshair: {
    mode: CrosshairMode.Normal,
    vertLine: {
      style: LineStyle.Dashed,
      color: 'rgba(120, 123, 134, 0.65)',
      labelBackgroundColor: THEMES.dark.crosshairLabel,
    },
    horzLine: {
      style: LineStyle.Dashed,
      color: 'rgba(120, 123, 134, 0.65)',
      labelBackgroundColor: THEMES.dark.crosshairLabel,
    },
  },
  rightPriceScale: {
    borderColor: THEMES.dark.borderColor,
    scaleMargins: { top: 0.1, bottom: 0.22 },
  },
  timeScale: {
    borderColor: THEMES.dark.borderColor,
    timeVisible: true,
    secondsVisible: false,
  },
});

let mainSeries = null;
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

function formatPrice(value) {
  return Number(value).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function resetLegendAndTicker() {
  legendSymbolEl.textContent = `${state.symbol} · ${state.timeframe}`;
  for (const el of [legendOEl, legendHEl, legendLEl, legendCEl, legendVEl]) {
    el.textContent = '--';
    el.classList.remove('up', 'down');
  }
  lastPriceEl.textContent = '--';
  priceChangeEl.textContent = '--';
  priceChangeEl.classList.remove('up', 'down');
  priceChangeEl.classList.add('neutral');
}

function updateLegend(bar) {
  if (!bar) return;
  const isUp = bar.close >= bar.open;
  const cls = isUp ? 'up' : 'down';

  legendSymbolEl.textContent = `${state.symbol} · ${state.timeframe}`;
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

  lastPriceEl.textContent = formatPrice(last.close);
  priceChangeEl.textContent = `${sign}${formatPrice(diff)} (${sign}${pct.toFixed(2)}%)`;
  priceChangeEl.classList.remove('up', 'down', 'neutral');
  priceChangeEl.classList.add(diff >= 0 ? 'up' : 'down');
}

function createMainSeries() {
  if (mainSeries) {
    chart.removeSeries(mainSeries);
  }

  if (state.chartType === 'candlestick') {
    mainSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#26a69a',
      downColor: '#ef5350',
      borderVisible: false,
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
      lastValueVisible: false,
    });
  } else if (state.chartType === 'bar') {
    mainSeries = chart.addSeries(BarSeries, {
      upColor: '#26a69a',
      downColor: '#ef5350',
      lastValueVisible: false,
    });
  } else if (state.chartType === 'area') {
    mainSeries = chart.addSeries(AreaSeries, {
      lineColor: '#2962ff',
      topColor: 'rgba(41, 98, 255, 0.35)',
      bottomColor: 'rgba(41, 98, 255, 0.02)',
      lineWidth: 2,
      lastValueVisible: false,
    });
  } else {
    mainSeries = chart.addSeries(LineSeries, {
      color: '#2962ff',
      lineWidth: 2,
      lastValueVisible: false,
    });
  }
}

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
      color: bar.close >= bar.open ? 'rgba(38, 166, 154, 0.45)' : 'rgba(239, 83, 80, 0.45)',
    })),
  );
  volumeSeries.applyOptions({ visible: state.showVolume });

  smaSeries.setData(calculateSMA(state.bars, 20));
  smaSeries.applyOptions({ visible: state.showSma });

  emaSeries.setData(calculateEMA(state.bars, 50));
  emaSeries.applyOptions({ visible: state.showEma });

  if (state.bars.length > 0) {
    updateHeaderTicker();
    updateLegend(state.bars[state.bars.length - 1]);
  } else {
    resetLegendAndTicker();
  }
  positionPriceCountdown();
}

function resetChartSeries() {
  state.bars = [];
  createMainSeries();
  syncSeriesData();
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
    color: bar.close >= bar.open ? 'rgba(38, 166, 154, 0.45)' : 'rgba(239, 83, 80, 0.45)',
  });

  if (state.showSma) {
    const sma = calculateSMA(state.bars, 20);
    if (sma.length > 0) smaSeries.update(sma[sma.length - 1]);
  }
  if (state.showEma) {
    const ema = calculateEMA(state.bars, 50);
    if (ema.length > 0) emaSeries.update(ema[ema.length - 1]);
  }

  updateHeaderTicker();
  updateLegend(bar);
  positionPriceCountdown();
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

let hoveredPrice = null;
let isHoveringPlusBtn = false;

hoverPlusBtn.addEventListener('mouseenter', () => {
  isHoveringPlusBtn = true;
});

hoverPlusBtn.addEventListener('mouseleave', () => {
  isHoveringPlusBtn = false;
});

hoverPlusBtn.addEventListener('click', () => {
  if (!mainSeries || hoveredPrice === null || !Number.isFinite(hoveredPrice)) return;
  mainSeries.createPriceLine({
    price: Number(hoveredPrice.toFixed(2)),
    color: '#2962ff',
    lineWidth: 1,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: true,
    title: '',
  });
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
  } else if (!isHoveringPlusBtn) {
    hoveredPrice = null;
    hoverPlusBtn.classList.add('hidden');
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

symbolSelect.addEventListener('change', (e) => {
  const nextSymbol = e.target.value;
  state.symbol = nextSymbol;
  fyersSymbolEl.value = nextSymbol;
  if (state.auth || state.envConfigured) {
    startFyersConnection({
      auth: state.auth,
      symbol: nextSymbol,
    });
  } else {
    resetChartSeries();
  }
});

document.getElementById('timeframe-group').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tf]');
  if (!btn) return;
  state.timeframe = btn.dataset.tf;
  updateBarCountdown();
  document.querySelectorAll('#timeframe-group .seg-btn').forEach((el) => {
    el.classList.toggle('active', el === btn);
  });
  if (state.auth || state.envConfigured) {
    startFyersConnection({
      auth: state.auth,
      symbol: state.symbol,
    });
  } else {
    resetChartSeries();
  }
});

document.getElementById('chart-type-group').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-type]');
  if (!btn) return;
  state.chartType = btn.dataset.type;
  document.querySelectorAll('#chart-type-group .seg-btn').forEach((el) => {
    el.classList.toggle('active', el === btn);
  });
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

toggleLiveBtn.addEventListener('click', () => {
  state.isLive = !state.isLive;
  toggleLiveBtn.classList.toggle('live-active', state.isLive);
  liveLabelEl.textContent = state.isLive ? 'Live' : 'Paused';
});

fitBtn.addEventListener('click', () => {
  chart.timeScale().fitContent();
});

themeBtn.addEventListener('click', () => {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
});

const resizeObserver = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const { width, height } = entry.contentRect;
    if (width > 0 && height > 0) {
      chart.applyOptions({ width, height });
      positionPriceCountdown();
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

let lastPillTop = null;
let lastPillWidth = null;
let lastPillPrice = '';
let lastPillTone = '';

function positionPriceCountdown() {
  if (!mainSeries || state.bars.length === 0) {
    if (!priceCountdownEl.classList.contains('hidden')) {
      priceCountdownEl.classList.add('hidden');
    }
    return;
  }
  const lastBar = state.bars[state.bars.length - 1];
  const y = mainSeries.priceToCoordinate(lastBar.close);
  if (y === null || !Number.isFinite(y)) {
    if (!priceCountdownEl.classList.contains('hidden')) {
      priceCountdownEl.classList.add('hidden');
    }
    return;
  }

  const maxTop = Math.max(18, chartContainer.clientHeight - 44);
  const top = Math.round(Math.min(Math.max(18, y), maxTop));
  const scaleWidth = chart.priceScale('right').width();
  const nextWidth = scaleWidth > 12 ? Math.max(52, Math.round(scaleWidth - 4)) : null;

  if (nextWidth !== null && nextWidth !== lastPillWidth) {
    lastPillWidth = nextWidth;
    priceCountdownEl.style.width = `${nextWidth}px`;
  }

  const nextPrice = lastBar.close.toFixed(2);
  if (nextPrice !== lastPillPrice) {
    lastPillPrice = nextPrice;
    pillPriceEl.textContent = nextPrice;
  }

  const nextTone =
    state.chartType === 'candlestick' || state.chartType === 'bar'
      ? lastBar.close >= lastBar.open
        ? 'up'
        : 'down'
      : '';
  if (nextTone !== lastPillTone) {
    lastPillTone = nextTone;
    priceCountdownEl.classList.remove('up', 'down');
    if (nextTone) priceCountdownEl.classList.add(nextTone);
  }

  if (top !== lastPillTop) {
    lastPillTop = top;
    priceCountdownEl.style.transform = `translate3d(0, calc(${top}px - 50%), 0)`;
  }

  if (priceCountdownEl.classList.contains('hidden')) {
    priceCountdownEl.classList.remove('hidden');
  }
}

function updateBarCountdown() {
  const step = TIMEFRAME_SECONDS[state.timeframe] || 900;
  const nowSec = Math.floor(Date.now() / 1000);
  const remaining = step - (nowSec % step);
  pillCountdownEl.textContent = formatCountdown(remaining);
}

function trackPricePillFrame() {
  positionPriceCountdown();
  requestAnimationFrame(trackPricePillFrame);
}

updateBarCountdown();
setInterval(updateBarCountdown, 1000);
requestAnimationFrame(trackPricePillFrame);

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
        if (![...symbolSelect.options].some((o) => o.value === cfg.symbol)) {
          const opt = document.createElement('option');
          opt.value = cfg.symbol;
          opt.textContent = cfg.symbol;
          symbolSelect.appendChild(opt);
        }
        symbolSelect.value = cfg.symbol;
      }
      if (cfg.configured) {
        startFyersConnection({
          auth: '',
          symbol: state.symbol,
        });
        return;
      }
    }
  } catch {
    // /fyers-config unavailable
  }

  setFyersStatus('disconnected', 'Set FYERS_TOKEN in .env or connect via FYERS');
}

void initApp();
