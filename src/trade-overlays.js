class TradeOverlaysRenderer {
  constructor(source) {
    this._source = source;
  }

  _drawChamferedPill(ctx, x, y, w, h, tip = 7) {
    const r = 4;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - tip, y);
    ctx.lineTo(x + w, y + h / 2);
    ctx.lineTo(x + w - tip, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  draw(target) {
    const { series, items, bracketPreview } = this._source;
    if (!series || (items.length === 0 && !bracketPreview)) {
      this._source._hitRects = [];
      this._source._pillRects = [];
      this._source._bracketRects = [];
      return;
    }

    target.useMediaCoordinateSpace((scope) => {
      const ctx = scope.context;
      const width = scope.mediaSize.width;
      const height = scope.mediaSize.height;
      const hitRects = [];
      const pillRects = [];
      const bracketRects = [];

      for (const item of items) {
        const y = series.priceToCoordinate(item.price);
        if (y === null || !Number.isFinite(y) || y < 10 || y > height - 10) continue;

        const isPosition = item.kind === 'position';
        const isBuy = item.isBuy;
        const accent = item.lineColor || (isBuy ? '#2962ff' : '#f23645');

        ctx.save();

        // Static dash-dot horizontal line across pane
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.25;
        if (isPosition) {
          ctx.setLineDash([]);
        } else {
          ctx.setLineDash([8, 3, 2, 3]);
        }
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
        ctx.setLineDash([]);

        const isActive = Boolean(
          item.hoveredPill || item.hoveredClose || item.pressedQty || item.hoveredBracket,
        );

        // Gradient sweep effect when hovering TP or SL
        if (item.hoveredBracket === 'tp' || item.hoveredBracket === 'sl') {
          const isTp = item.hoveredBracket === 'tp';
          const goUp = (item.isBuy && isTp) || (!item.isBuy && !isTp);
          const spanH = 72;
          const gradYEnd = goUp ? y - spanH : y + spanH;
          const grad = ctx.createLinearGradient(0, y, 0, gradYEnd);
          const glowRgb = isTp ? '8, 153, 129' : '245, 158, 11';
          grad.addColorStop(0, `rgba(${glowRgb}, 0.22)`);
          grad.addColorStop(1, `rgba(${glowRgb}, 0)`);
          ctx.save();
          ctx.fillStyle = grad;
          ctx.fillRect(0, goUp ? gradYEnd : y, width, spanH);
          ctx.restore();
        }
        const haloColor =
          accent === '#f23645'
            ? 'rgba(242, 54, 69, 0.26)'
            : accent === '#f59e0b'
              ? 'rgba(245, 158, 11, 0.26)'
              : 'rgba(41, 98, 255, 0.26)';
        const tintColor =
          accent === '#f23645'
            ? 'rgba(242, 54, 69, 0.18)'
            : accent === '#f59e0b'
              ? 'rgba(245, 158, 11, 0.18)'
              : 'rgba(41, 98, 255, 0.18)';

        // Anchor ring near right axis (visible on hover / pressed)
        if (isActive) {
          const dotX = width - 46;
          ctx.fillStyle = haloColor;
          ctx.beginPath();
          ctx.arc(dotX, y, 7, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#0b0e14';
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(dotX, y, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Measure pill
        ctx.font = '600 11px JetBrains Mono, monospace';
        ctx.textBaseline = 'middle';

        const qtyText = item.qtyLabel;
        const infoText = item.infoLabel;
        const gripW = isActive ? 15 : 8;
        const padX = 7;
        const qtyW = gripW + ctx.measureText(qtyText).width + padX;
        const infoW = ctx.measureText(infoText).width + padX * 2 + 6;
        const totalW = qtyW + infoW;
        const pillH = 22;
        const pillX = Math.max(36, width - totalW - 58);
        const pillY = Math.round(y - pillH / 2);

        // Circular (-) cancel/close button to the left of the pill (visible on hover / pressed)
        const circleR = 9;
        const circleX = pillX - circleR - 6;
        const circleY = y;

        if (isActive) {
          ctx.fillStyle = item.hoveredClose ? '#f23645' : '#0b0e14';
          ctx.strokeStyle = item.hoveredClose ? '#f23645' : accent;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(circleX, circleY, circleR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.strokeStyle = item.hoveredClose ? '#ffffff' : accent;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(circleX - 4, circleY);
          ctx.lineTo(circleX + 4, circleY);
          ctx.stroke();
        }

        // Outer translucent halo ring when pressed
        if (item.pressedQty) {
          ctx.save();
          this._drawChamferedPill(ctx, pillX - 3, pillY - 3, totalW + 6, pillH + 6, 8);
          ctx.fillStyle = haloColor;
          ctx.fill();
          ctx.restore();
        }

        // Chamfered pill body
        this._drawChamferedPill(ctx, pillX, pillY, totalW, pillH, 7);
        ctx.fillStyle = '#0b0e14';
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Clip inside chamfered pill
        ctx.save();
        this._drawChamferedPill(ctx, pillX, pillY, totalW, pillH, 7);
        ctx.clip();

        if (isActive) {
          // Solid grip strip on far left
          ctx.fillStyle = accent;
          ctx.fillRect(pillX, pillY, gripW, pillH);

          // Grip dots (⋮⋮)
          ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
          for (let gx = 0; gx < 2; gx += 1) {
            for (let gy = 0; gy < 3; gy += 1) {
              ctx.beginPath();
              ctx.arc(pillX + 5 + gx * 3.8, pillY + 7 + gy * 4, 0.9, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // Tinted qty section
          ctx.fillStyle = tintColor;
          ctx.fillRect(pillX + gripW, pillY, qtyW - gripW, pillH);
        }

        // Vertical separator between qty and label
        ctx.strokeStyle = isActive ? accent : 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pillX + qtyW, pillY + 3);
        ctx.lineTo(pillX + qtyW, pillY + pillH - 3);
        ctx.stroke();

        // Info text
        ctx.fillStyle = accent;
        ctx.fillText(qtyText, pillX + gripW + 2, y);
        ctx.fillText(infoText, pillX + qtyW + padX, y);

        ctx.restore();

        // Draw [⋮⋮ TP > and [⋮⋮ SL > mini-tags on hover for parent orders/positions (only if not already set)
        if (isActive && item.allowBrackets !== false) {
          const bW = 46;
          const bH = 18;
          const tpY = Math.round(y - 23 - bH / 2);
          const slY = Math.round(y + 23 - bH / 2);
          const bracketDefs = [];
          if (!item.hasTp) bracketDefs.push(['tp', tpY, 'TP', '#089981', 'Drag to add take profit']);
          if (!item.hasSl) bracketDefs.push(['sl', slY, 'SL', '#f59e0b', 'Drag to add stop loss']);

          for (const [bKind, bY, bLabel, bAccent, bTip] of bracketDefs) {
            const isHoveredB = item.hoveredBracket === bKind;
            this._drawChamferedPill(ctx, pillX, bY, bW, bH, 5);
            ctx.fillStyle = isHoveredB ? '#1b1d24' : '#111318';
            ctx.fill();
            ctx.strokeStyle = isHoveredB ? bAccent : '#363a45';
            ctx.lineWidth = 1;
            ctx.stroke();

            // Grip dots
            ctx.fillStyle = isHoveredB ? bAccent : 'rgba(156, 163, 175, 0.7)';
            for (let gx = 0; gx < 2; gx += 1) {
              for (let gy = 0; gy < 3; gy += 1) {
                ctx.beginPath();
                ctx.arc(pillX + 5 + gx * 3.2, bY + 5 + gy * 4, 0.75, 0, Math.PI * 2);
                ctx.fill();
              }
            }

            ctx.font = '600 10px Inter, sans-serif';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = isHoveredB ? bAccent : '#9ca3af';
            ctx.fillText(bLabel, pillX + 14, bY + bH / 2);

            if (isHoveredB) {
              ctx.save();
              ctx.font = '500 11px Inter, sans-serif';
              const tipW = ctx.measureText(bTip).width + 16;
              const tipH = 22;
              const tipX = Math.max(8, Math.min(pillX + bW / 2 - tipW / 2, width - tipW - 8));
              const tipY = bY - tipH - 6;
              ctx.fillStyle = '#26262e';
              ctx.beginPath();
              ctx.roundRect(tipX, tipY, tipW, tipH, 4);
              ctx.fill();
              ctx.fillStyle = '#e5e7eb';
              ctx.textAlign = 'center';
              ctx.fillText(bTip, tipX + tipW / 2, tipY + tipH / 2);
              ctx.restore();
            }

            bracketRects.push({
              x: pillX,
              y: bY,
              w: bW,
              h: bH,
              kind: bKind,
              item,
            });
          }
        }

        ctx.restore();

        hitRects.push({
          x: circleX - circleR - 3,
          y: circleY - circleR - 3,
          w: (circleR + 3) * 2,
          h: (circleR + 3) * 2,
          item,
        });
        pillRects.push({
          x: pillX,
          y: pillY,
          w: totalW,
          h: pillH,
          qtyW,
          hoverZoneX: circleX - circleR - 6,
          hoverZoneW: totalW + circleR * 2 + 18,
          hoverZonePadY: isActive ? 34 : 4,
          item,
        });
      }

      if (bracketPreview) {
        const py = series.priceToCoordinate(bracketPreview.price);
        const oy = series.priceToCoordinate(bracketPreview.originPrice);
        if (py !== null && Number.isFinite(py) && py >= 6 && py <= height - 6) {
          const isTp = bracketPreview.kind === 'tp';
          const bColor = isTp ? '#089981' : '#f23645';
          const dotX = width - 46;

          ctx.save();
          // Vertical connector line between parent anchor dot and dragged TP/SL ring
          if (oy !== null && Number.isFinite(oy)) {
            ctx.strokeStyle = '#2962ff';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(dotX, oy);
            ctx.lineTo(dotX, py);
            ctx.stroke();
          }

          // Dotted horizontal line
          ctx.strokeStyle = bColor;
          ctx.lineWidth = 1.1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(0, py);
          ctx.lineTo(width, py);
          ctx.stroke();
          ctx.setLineDash([]);

          // Hollow anchor ring
          ctx.fillStyle = '#0b0e14';
          ctx.strokeStyle = bColor;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(dotX, py, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // Chamfered preview pill with live projected PnL
          const qtyVal = bracketPreview.qty || 0;
          const diff = isTp
            ? Math.abs(bracketPreview.price - bracketPreview.originPrice)
            : -Math.abs(bracketPreview.price - bracketPreview.originPrice);
          const pnl = diff * qtyVal;
          const pnlStr = `${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} INR`;
          const qtyStr = String(qtyVal || bracketPreview.kind.toUpperCase());

          ctx.font = '600 11px JetBrains Mono, monospace';
          ctx.textBaseline = 'middle';
          const gripW = 15;
          const padX = 7;
          const qW = gripW + ctx.measureText(qtyStr).width + padX;
          const iW = ctx.measureText(pnlStr).width + padX * 2 + 6;
          const tW = qW + iW;
          const pH = 22;
          const pX = Math.max(36, width - tW - 58);
          const pY = Math.round(py - pH / 2);

          // (-) circle
          const cR = 9;
          const cX = pX - cR - 6;
          ctx.fillStyle = '#0b0e14';
          ctx.strokeStyle = bColor;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(cX, py, cR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(cX - 4, py);
          ctx.lineTo(cX + 4, py);
          ctx.stroke();

          // Chamfered pill
          this._drawChamferedPill(ctx, pX, pY, tW, pH, 7);
          ctx.fillStyle = '#0b0e14';
          ctx.fill();
          ctx.strokeStyle = bColor;
          ctx.lineWidth = 1.2;
          ctx.stroke();

          ctx.save();
          this._drawChamferedPill(ctx, pX, pY, tW, pH, 7);
          ctx.clip();

          ctx.fillStyle = bColor;
          ctx.fillRect(pX, pY, qW, pH);

          ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
          for (let gx = 0; gx < 2; gx += 1) {
            for (let gy = 0; gy < 3; gy += 1) {
              ctx.beginPath();
              ctx.arc(pX + 5 + gx * 3.8, pY + 7 + gy * 4, 0.9, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          ctx.fillStyle = '#ffffff';
          ctx.fillText(qtyStr, pX + gripW, py);
          ctx.fillStyle = bColor;
          ctx.fillText(pnlStr, pX + qW + padX, py);
          ctx.restore();
          ctx.restore();
        }
      }

      this._source._hitRects = hitRects;
      this._source._pillRects = pillRects;
      this._source._bracketRects = bracketRects;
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
    this.bracketPreview = null;
    this._hitRects = [];
    this._pillRects = [];
    this._bracketRects = [];
    this._requestUpdate = null;
    this._paneView = new TradeOverlaysPaneView(this);
  }

  setBracketPreview(preview) {
    this.bracketPreview = preview;
    this.refresh();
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

  hitTestOrderPill(x, y) {
    for (const rect of this._pillRects) {
      if (
        (rect.item.kind === 'order' || rect.item.kind === 'bracket') &&
        rect.item.onModify &&
        x >= rect.x &&
        x <= rect.x + rect.w &&
        y >= rect.y &&
        y <= rect.y + rect.h
      ) {
        return rect.item;
      }
    }
    return null;
  }

  hitTestHoverZone(x, y) {
    for (const rect of this._pillRects) {
      const padY = rect.hoverZonePadY || 4;
      if (
        x >= rect.hoverZoneX &&
        x <= rect.hoverZoneX + rect.hoverZoneW &&
        y >= rect.y - padY &&
        y <= rect.y + rect.h + padY
      ) {
        return rect.item;
      }
    }
    return null;
  }

  hitTestBracket(x, y) {
    for (const rect of this._bracketRects) {
      if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
        return { kind: rect.kind, item: rect.item };
      }
    }
    return null;
  }

  hitTestOrderQty(x, y) {
    for (const rect of this._pillRects) {
      if (x >= rect.x && x <= rect.x + rect.qtyW && y >= rect.y && y <= rect.y + rect.h) {
        return rect.item;
      }
    }
    return null;
  }

  refresh() {
    this._requestUpdate?.();
  }
}
