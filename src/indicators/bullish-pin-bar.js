export const DEFAULT_BPB_CONFIG = {
  atrLength: 14,
  maxCandleATR: 0.7,
  maxBodyPercent: 30,
  minWickPercent: 60,
  maxOppositeWick: 20,
  color: '#00ff00',
};

export function computeBullishPinBars(bars, userConfig = DEFAULT_BPB_CONFIG) {
  const cfg = { ...DEFAULT_BPB_CONFIG, ...userConfig };
  const nBars = Array.isArray(bars) ? bars.length : 0;
  if (nBars < 2) return [];

  const atrLen = Math.max(1, Number(cfg.atrLength) || 14);
  const maxCandleATR = Number(cfg.maxCandleATR) || 0.7;
  const maxBodyPercent = Number(cfg.maxBodyPercent) || 30;
  const minWickPercent = Number(cfg.minWickPercent) || 60;
  const maxOppositeWick = Number(cfg.maxOppositeWick) || 20;

  const pins = [];
  let trSum = 0;
  let rmaAtr = 0;

  for (let i = 0; i < nBars; i += 1) {
    const b = bars[i];
    const prevClose = i > 0 ? bars[i - 1].close : b.open;
    const tr = Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose));

    if (i < atrLen) {
      trSum += tr;
      rmaAtr = trSum / (i + 1);
    } else {
      rmaAtr = (rmaAtr * (atrLen - 1) + tr) / atrLen;
    }

    if (i + 1 < atrLen || rmaAtr <= 0) continue;

    const candleRange = b.high - b.low;
    if (candleRange <= 0 || candleRange > rmaAtr * maxCandleATR) continue;

    const body = Math.abs(b.close - b.open);
    const upperWick = b.high - Math.max(b.close, b.open);
    const lowerWick = Math.min(b.close, b.open) - b.low;

    const bodyPercent = (body / candleRange) * 100;
    const lowerPercent = (lowerWick / candleRange) * 100;
    const upperPercent = (upperWick / candleRange) * 100;

    if (
      bodyPercent <= maxBodyPercent &&
      lowerPercent >= minWickPercent &&
      upperPercent <= maxOppositeWick
    ) {
      pins.push({ time: b.time, low: b.low });
    }
  }

  return pins;
}

class BullishPinBarRenderer {
  constructor(source) {
    this._source = source;
  }

  draw(target) {
    const { visible, chart, series, pins, config } = this._source;
    if (!visible || !chart || !series || !pins.length) return;

    const timeScale = chart.timeScale();
    const fill = config.color || '#00ff00';

    target.useBitmapCoordinateSpace((scope) => {
      const ctx = scope.context;
      const ratio = scope.horizontalPixelRatio;
      const vRatio = scope.verticalPixelRatio;
      const canvasW = scope.bitmapSize.width;
      const halfW = 5 * ratio;
      const triH = 8 * vRatio;
      const offsetTop = 6 * vRatio;

      ctx.save();
      ctx.fillStyle = fill;

      for (const pin of pins) {
        const xRaw = timeScale.timeToCoordinate(pin.time);
        const yRaw = series.priceToCoordinate(pin.low);
        if (xRaw === null || yRaw === null) continue;

        const cx = Math.round(xRaw * ratio);
        if (cx < -halfW || cx > canvasW + halfW) continue;
        const tipY = Math.round(yRaw * vRatio) + offsetTop;

        ctx.beginPath();
        ctx.moveTo(cx, tipY);
        ctx.lineTo(cx - halfW, tipY + triH);
        ctx.lineTo(cx + halfW, tipY + triH);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();
    });
  }
}

class BullishPinBarPaneView {
  constructor(source) {
    this._renderer = new BullishPinBarRenderer(source);
  }

  zOrder() {
    return 'top';
  }

  renderer() {
    return this._renderer;
  }
}

export class BullishPinBarPrimitive {
  constructor(initialConfig = DEFAULT_BPB_CONFIG) {
    this.chart = null;
    this.series = null;
    this.visible = false;
    this.bars = [];
    this.config = { ...DEFAULT_BPB_CONFIG, ...initialConfig };
    this.pins = [];
    this._requestUpdate = null;
    this._paneView = new BullishPinBarPaneView(this);
  }

  attached({ chart, series, requestUpdate }) {
    this.chart = chart;
    this.series = series;
    this._requestUpdate = requestUpdate;
  }

  detached() {
    this.chart = null;
    this.series = null;
    this._requestUpdate = null;
  }

  paneViews() {
    return [this._paneView];
  }

  setConfig(nextConfig) {
    this.config = { ...DEFAULT_BPB_CONFIG, ...nextConfig };
    this.pins = this.visible ? computeBullishPinBars(this.bars, this.config) : [];
    this.refresh();
  }

  setBars(bars) {
    this.bars = bars;
    this.pins = this.visible ? computeBullishPinBars(bars, this.config) : [];
    this.refresh();
  }

  setVisible(visible) {
    this.visible = visible;
    this.pins = visible ? computeBullishPinBars(this.bars, this.config) : [];
    this.refresh();
  }

  refresh() {
    this._requestUpdate?.();
  }
}
