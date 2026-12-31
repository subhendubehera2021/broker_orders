export const DEFAULT_LS_CONFIG = {
  length: 14,
  area: 'Wick Extremity',
  filterOptions: 'Count',
  filterValue: 0,
  showTop: true,
  topCss: '#f23645',
  showBtm: true,
  btmCss: '#089981',
  labelSize: 'Tiny',
};

function hexToRgba(hex, alpha) {
  const clean = String(hex || '#f23645').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return `rgba(242, 54, 69, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function formatCompactVolume(vol) {
  if (!Number.isFinite(vol) || vol <= 0) return '0';
  if (vol >= 1e6) return `${(vol / 1e6).toFixed(2)}M`;
  if (vol >= 1e3) return `${(vol / 1e3).toFixed(1)}K`;
  return String(Math.round(vol));
}

export function computeLiquiditySwings(bars, userConfig = DEFAULT_LS_CONFIG) {
  const cfg = { ...DEFAULT_LS_CONFIG, ...userConfig };
  const length = Math.max(2, Number(cfg.length) || 14);

  if (!Array.isArray(bars) || bars.length < length * 2 + 1) {
    return { highs: [], lows: [] };
  }

  const highs = [];
  const lows = [];

  let activeHigh = null;
  let activeLow = null;

  for (let n = length * 2; n < bars.length; n += 1) {
    const pIdx = n - length;
    const pivotBar = bars[pIdx];

    let isPivotHigh = true;
    let isPivotLow = true;
    for (let j = pIdx - length; j <= pIdx + length; j += 1) {
      if (j === pIdx) continue;
      if (bars[j].high > pivotBar.high) isPivotHigh = false;
      if (bars[j].low < pivotBar.low) isPivotLow = false;
      if (!isPivotHigh && !isPivotLow) break;
    }

    if (cfg.showTop) {
      if (isPivotHigh) {
        if (activeHigh && !activeHigh.crossed) {
          activeHigh.endIdx = pIdx;
          activeHigh.endTime = pivotBar.time;
        }
        activeHigh = {
          kind: 'high',
          x1Idx: pIdx,
          x1Time: pivotBar.time,
          endIdx: n,
          endTime: bars[n].time,
          top: pivotBar.high,
          btm:
            cfg.area === 'Full Range'
              ? pivotBar.low
              : Math.max(pivotBar.close, pivotBar.open),
          crossed: false,
          count: 0,
          vol: 0,
        };
        highs.push(activeHigh);
      } else if (activeHigh) {
        if (pivotBar.low < activeHigh.top && pivotBar.high > activeHigh.btm) {
          activeHigh.count += 1;
          activeHigh.vol += pivotBar.volume || 0;
        }
        if (!activeHigh.crossed && bars[n].close > activeHigh.top) {
          activeHigh.crossed = true;
          activeHigh.endIdx = n;
          activeHigh.endTime = bars[n].time;
        } else if (!activeHigh.crossed) {
          activeHigh.endIdx = n;
          activeHigh.endTime = bars[n].time;
        }
      }
    }

    if (cfg.showBtm) {
      if (isPivotLow) {
        if (activeLow && !activeLow.crossed) {
          activeLow.endIdx = pIdx;
          activeLow.endTime = pivotBar.time;
        }
        activeLow = {
          kind: 'low',
          x1Idx: pIdx,
          x1Time: pivotBar.time,
          endIdx: n,
          endTime: bars[n].time,
          top:
            cfg.area === 'Full Range'
              ? pivotBar.high
              : Math.min(pivotBar.close, pivotBar.open),
          btm: pivotBar.low,
          crossed: false,
          count: 0,
          vol: 0,
        };
        lows.push(activeLow);
      } else if (activeLow) {
        if (pivotBar.low < activeLow.top && pivotBar.high > activeLow.btm) {
          activeLow.count += 1;
          activeLow.vol += pivotBar.volume || 0;
        }
        if (!activeLow.crossed && bars[n].close < activeLow.btm) {
          activeLow.crossed = true;
          activeLow.endIdx = n;
          activeLow.endTime = bars[n].time;
        } else if (!activeLow.crossed) {
          activeLow.endIdx = n;
          activeLow.endTime = bars[n].time;
        }
      }
    }
  }

  return { highs, lows };
}

class LiquiditySwingsRenderer {
  constructor(source) {
    this._source = source;
  }

  draw(target) {
    const { chart, series, visible, swings, bars, config } = this._source;
    if (!chart || !series || !visible || !swings || bars.length === 0) return;

    const all = [...swings.highs, ...swings.lows];
    if (all.length === 0) return;

    const filterVal = Number(config.filterValue) || 0;
    const fontSize = config.labelSize === 'Normal' ? 12 : config.labelSize === 'Small' ? 11 : 10;

    target.useBitmapCoordinateSpace((scope) => {
      const ctx = scope.context;
      const timeScale = chart.timeScale();
      const ratio = scope.horizontalPixelRatio;
      const vRatio = scope.verticalPixelRatio;
      const canvasW = scope.bitmapSize.width;
      const lineW = Math.max(1, Math.round(vRatio));

      for (const sw of all) {
        const metric = config.filterOptions === 'Volume' ? sw.vol : sw.count;
        if (metric <= filterVal) continue;

        const x1Raw = timeScale.timeToCoordinate(sw.x1Time);
        const xEndRaw = timeScale.timeToCoordinate(sw.endTime);
        const yTopRaw = series.priceToCoordinate(sw.top);
        const yBtmRaw = series.priceToCoordinate(sw.btm);
        if (x1Raw === null || xEndRaw === null || yTopRaw === null || yBtmRaw === null) continue;

        const x1 = Math.round(x1Raw * ratio);
        const xEnd = Math.min(canvasW, Math.round(xEndRaw * ratio));
        const yTop = Math.round(yTopRaw * vRatio);
        const yBtm = Math.round(yBtmRaw * vRatio);
        if (xEnd < 0 || x1 > canvasW) continue;

        const isHigh = sw.kind === 'high';
        const lineCss = isHigh ? config.topCss : config.btmCss;
        const areaCss = hexToRgba(lineCss, 0.28);
        const faintAreaCss = hexToRgba(lineCss, 0.09);

        const boxTop = Math.min(yTop, yBtm);
        const boxH = Math.max(2 * vRatio, Math.abs(yBtm - yTop));

        const zoneEndIdx = Math.min(bars.length - 1, sw.x1Idx + Math.max(1, sw.count));
        const xZoneEndRaw = timeScale.timeToCoordinate(bars[zoneEndIdx].time);
        const xZoneEnd = xZoneEndRaw !== null ? Math.round(xZoneEndRaw * ratio) : xEnd;

        ctx.save();
        if (sw.count > 0) {
          ctx.fillStyle = areaCss;
          ctx.fillRect(x1, boxTop, Math.max(3 * ratio, xZoneEnd - x1), boxH);
        }

        if (!sw.crossed && xEnd > x1) {
          ctx.fillStyle = faintAreaCss;
          ctx.fillRect(x1, boxTop, xEnd - x1, boxH);
        }

        // Pixel-aligned line for crisp TradingView rendering
        const rawLevelY = isHigh ? yTop : yBtm;
        const levelY = lineW % 2 === 1 ? rawLevelY + 0.5 : rawLevelY;
        ctx.strokeStyle = lineCss;
        ctx.lineWidth = lineW;
        ctx.lineCap = 'butt';
        if (sw.crossed) {
          ctx.setLineDash([5 * ratio, 5 * ratio]);
        }
        ctx.beginPath();
        ctx.moveTo(x1, levelY);
        ctx.lineTo(xEnd, levelY);
        ctx.stroke();
        ctx.setLineDash([]);

        if (sw.vol > 0) {
          ctx.font = `500 ${fontSize * vRatio}px Inter, -apple-system, sans-serif`;
          ctx.fillStyle = lineCss;
          ctx.textAlign = 'center';
          ctx.textBaseline = isHigh ? 'bottom' : 'top';
          ctx.fillText(
            formatCompactVolume(sw.vol),
            x1,
            isHigh ? levelY - 4 * vRatio : levelY + 4 * vRatio,
          );
        }

        ctx.restore();
      }
    });
  }
}

class LiquiditySwingsPaneView {
  constructor(source) {
    this._renderer = new LiquiditySwingsRenderer(source);
  }

  zOrder() {
    return 'bottom';
  }

  renderer() {
    return this._renderer;
  }
}

export class LiquiditySwingsPrimitive {
  constructor(initialConfig = DEFAULT_LS_CONFIG) {
    this.chart = null;
    this.series = null;
    this.visible = false;
    this.bars = [];
    this.config = { ...DEFAULT_LS_CONFIG, ...initialConfig };
    this.swings = { highs: [], lows: [] };
    this._requestUpdate = null;
    this._paneView = new LiquiditySwingsPaneView(this);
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
    this.config = { ...DEFAULT_LS_CONFIG, ...nextConfig };
    this.swings = this.visible ? computeLiquiditySwings(this.bars, this.config) : { highs: [], lows: [] };
    this.refresh();
  }

  setBars(bars) {
    this.bars = bars;
    this.swings = this.visible ? computeLiquiditySwings(bars, this.config) : { highs: [], lows: [] };
    this.refresh();
  }

  setVisible(visible) {
    this.visible = visible;
    this.swings = visible ? computeLiquiditySwings(this.bars, this.config) : { highs: [], lows: [] };
    this.refresh();
  }

  refresh() {
    this._requestUpdate?.();
  }
}
