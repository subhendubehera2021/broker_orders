class DrawingsRenderer {
  constructor(source) {
    this._source = source;
  }

  draw(target) {
    const { chart, series, drawings, preview } = this._source;
    if (!chart || !series) return;

    const allItems = preview ? [...drawings, preview] : drawings;
    if (allItems.length === 0) return;

    target.useMediaCoordinateSpace((scope) => {
      const ctx = scope.context;
      const timeScale = chart.timeScale();
      const width = scope.mediaSize.width;

      for (const item of allItems) {
        const x1 = timeScale.timeToCoordinate(item.p1.time);
        const y1 = series.priceToCoordinate(item.p1.price);
        if (x1 === null || y1 === null) continue;

        if (item.type === 'ray') {
          ctx.save();
          ctx.strokeStyle = item.color || '#2962ff';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(width, y1);
          ctx.stroke();

          ctx.fillStyle = item.color || '#2962ff';
          ctx.beginPath();
          ctx.arc(x1, y1, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        if (!item.p2) continue;
        const x2 = timeScale.timeToCoordinate(item.p2.time);
        const y2 = series.priceToCoordinate(item.p2.price);
        if (x2 === null || y2 === null) continue;

        if (item.type === 'trendline') {
          ctx.save();
          ctx.strokeStyle = item.color || '#2962ff';
          ctx.lineWidth = 1.75;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          ctx.fillStyle = item.color || '#2962ff';
          for (const [px, py] of [
            [x1, y1],
            [x2, y2],
          ]) {
            ctx.beginPath();
            ctx.arc(px, py, 3.5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        } else if (item.type === 'measure') {
          const left = Math.min(x1, x2);
          const top = Math.min(y1, y2);
          const boxW = Math.abs(x2 - x1);
          const boxH = Math.abs(y2 - y1);
          const diff = item.p2.price - item.p1.price;
          const pct = item.p1.price ? (diff / item.p1.price) * 100 : 0;
          const isUp = diff >= 0;
          const fill = isUp ? 'rgba(38, 166, 154, 0.16)' : 'rgba(239, 83, 80, 0.16)';
          const stroke = isUp ? '#26a69a' : '#ef5350';

          ctx.save();
          ctx.fillStyle = fill;
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1.25;
          ctx.fillRect(left, top, boxW, boxH);
          ctx.strokeRect(left, top, boxW, boxH);

          const sign = isUp ? '+' : '';
          const label = `${sign}${diff.toFixed(2)} (${sign}${pct.toFixed(2)}%)`;
          ctx.font = '600 11px JetBrains Mono, monospace';
          const textW = ctx.measureText(label).width + 14;
          const labelX = Math.max(6, Math.min(left + boxW / 2 - textW / 2, width - textW - 6));
          const labelY = Math.max(24, top - 6);

          ctx.fillStyle = stroke;
          ctx.beginPath();
          ctx.roundRect(labelX, labelY - 18, textW, 20, 4);
          ctx.fill();

          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, labelX + textW / 2, labelY - 8);
          ctx.restore();
        }
      }
    });
  }
}

class DrawingsPaneView {
  constructor(source) {
    this._renderer = new DrawingsRenderer(source);
  }

  zOrder() {
    return 'top';
  }

  renderer() {
    return this._renderer;
  }
}

export class DrawingsPrimitive {
  constructor() {
    this.chart = null;
    this.series = null;
    this.drawings = [];
    this.preview = null;
    this._requestUpdate = null;
    this._paneView = new DrawingsPaneView(this);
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

  addDrawing(item) {
    this.drawings.push(item);
    this.preview = null;
    this.refresh();
  }

  setPreview(item) {
    this.preview = item;
    this.refresh();
  }

  clearAll() {
    this.drawings = [];
    this.preview = null;
    this.refresh();
  }

  refresh() {
    this._requestUpdate?.();
  }
}
