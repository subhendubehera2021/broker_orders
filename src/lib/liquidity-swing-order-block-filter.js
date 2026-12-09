const DEFAULT_MINIMUM_GAP_PERCENT = 0.4;

function validateSwing(swing) {
  if (
    !swing ||
    !["high", "low"].includes(swing.side) ||
    !Number.isFinite(swing.level) ||
    swing.level <= 0
  ) {
    throw new TypeError("Swing must have side 'high' or 'low' and a positive finite level");
  }
}

function validateOrderBlocks(orderBlocks, timeframe) {
  if (!Array.isArray(orderBlocks)) {
    throw new TypeError(`${timeframe} order blocks must be an array`);
  }

  return orderBlocks.map((orderBlock, index) => {
    if (
      !Number.isFinite(orderBlock?.bottom) ||
      !Number.isFinite(orderBlock?.top) ||
      orderBlock.bottom <= 0 ||
      orderBlock.bottom > orderBlock.top
    ) {
      throw new TypeError(
        `${timeframe} order block at index ${index} must have positive finite bottom and top prices`
      );
    }

    return {
      timeframe,
      bottom: orderBlock.bottom,
      top: orderBlock.top
    };
  });
}

export function validateLiquiditySwingOrderBlockGap(
  swing,
  oneMinuteOrderBlocks,
  fiveMinuteOrderBlocks,
  minimumGapPercent = DEFAULT_MINIMUM_GAP_PERCENT
) {
  validateSwing(swing);
  if (!Number.isFinite(minimumGapPercent) || minimumGapPercent < 0) {
    throw new RangeError("minimumGapPercent must be a non-negative finite number");
  }

  const orderBlocks = [
    ...validateOrderBlocks(oneMinuteOrderBlocks, "1m"),
    ...validateOrderBlocks(fiveMinuteOrderBlocks, "5m")
  ];
  const blockingBlocks = orderBlocks.flatMap(orderBlock => {
    let gap = null;

    if (swing.side === "high") {
      if (orderBlock.top <= swing.level) return [];
      gap = Math.max(orderBlock.bottom - swing.level, 0);
    } else {
      if (orderBlock.bottom >= swing.level) return [];
      gap = Math.max(swing.level - orderBlock.top, 0);
    }

    const gapPercent = (gap / swing.level) * 100;
    if (gapPercent >= minimumGapPercent) return [];

    return [{
      ...orderBlock,
      gap,
      gapPercent
    }];
  });

  return {
    valid: blockingBlocks.length === 0,
    swingSide: swing.side,
    swingLevel: swing.level,
    minimumGapPercent,
    blockingBlocks
  };
}
