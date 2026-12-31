class TradeOverlaysRenderer {
  constructor(source) {
    this._source = source;
  }

  draw(target) {
    const { series, items } = this._source;
    if (!series || items.length === 0) {
      this._source._hitRects = [];
      return;
    }

    target.useMediaCoordinateSpace((scope) => {
      const ctx = scope.context;
      const width = scope.mediaSize.width;
      const height = scope.mediaSize.height;
      const hitRects = [];

      for (const item of items) {
        const y = series.priceToCoordinate(item.price);
        if (y === null || !Number.isFinite(y) || y < 8 || y > height - 8) continue;

        const isPosition = item.kind === 'position';
        const isBuy = item.isBuy;
        const lineColor = isBuy ? '#2962ff' : '#f23645';

        // Horizontal line across pane
        ctx.save();
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 1;
        if (!isPosition) {
          ctx.setLineDash([4, 4]);
        }
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
        ctx.restore();

        // TradingView-style pill on the right side
        ctx.save();
        ctx.font = '600 11px JetBrains Mono, monospace';
        ctx.textBaseline = 'middle';

        const qtyText = item.qtyLabel;
        const infoText = item.infoLabel;
        const closeText = '✕';

        const padX = 7;
        const qtyW = ctx.measureText(qtyText).width + padX * 2;
        const infoW = ctx.measureText(infoText).width + padX * 2;
        const closeW = 22;
        const totalW = qtyW + infoW + closeW;
        const pillH = 22;
        const pillX = Math.max(8, width - totalW - 14);
        const pillY = Math.round(y - pillH / 2);

        // Outer pill background + border
        ctx.fillStyle = '#141418';
        ctx.strokeStyle = '#2a2e39';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, totalW, pillH, 4);
        ctx.fill();
        ctx.stroke();

        // Clip inside rounded rect for clean colored left segment
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, totalW, pillH, 4);
        ctx.clip();

        // Qty badge
        ctx.fillStyle = lineColor;
        ctx.fillRect(pillX, pillY, qtyW, pillH);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(qtyText, pillX + padX, y);

        // Info text (PnL or Order Type @ Price)
        ctx.fillStyle = item.infoColor || '#d1d4dc';
        ctx.fillText(infoText, pillX + qtyW + padX, y);

        // Close button divider & X
        const closeX = pillX + qtyW + infoW;
        ctx.strokeStyle = '#2a2e39';
        ctx.beginPath();
        ctx.moveTo(closeX, pillY);
        ctx.lineTo(closeX, pillY + pillH);
        ctx.stroke();

        ctx.fillStyle = item.hoveredClose ? '#f23645' : '#141418';
        ctx.fillRect(closeX + 1, pillY, closeW - 1, pillH);
        ctx.fillStyle = item.hoveredClose ? '#ffffff' : '#787b86';
        ctx.textAlign = 'center';
        ctx.fillText(closeText, closeX + closeW / 2, y);

        ctx.restore();
        ctx.restore();

        hitRects.push({
          x: closeX,
          y: pillY,
          w: closeW,
          h: pillH,
          item,
        });
      }

      this._source._hitRects = hitRects;
    });
  }
}

class TradeOverlaysPaneView {
  constructor(source) {
    this._renderer = new TradeOverlaysRenderer(source);
  }

  zOrder() {
    return 'top';
  }

  renderer() {
    return this._renderer;
  }
}

export class TradeOverlaysPrimitive {
  constructor() {
    this.series = null;
    this.items = [];
    this._hitRects = [];
    this._requestUpdate = null;
    this._paneView = new TradeOverlaysPaneView(this);
  }

  attached({ series, requestUpdate }) {
    this.series = series;
    this._requestUpdate = requestUpdate;
  }

  detached() {
    this.series = null;
    this._requestUpdate = null;
  }

  paneViews() {
    return [this._paneView];
  }

  setItems(items) {
    this.items = items;
    this.refresh();
  }

  hitTestClose(x, y) {
    for (const rect of this._hitRects) {
      if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
        return rect.item;
      }
    }
    return null;
  }

  refresh() {
    this._requestUpdate?.();
  }
}
