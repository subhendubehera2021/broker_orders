export const DEFAULT_SMC_CONFIG = {
  mode: 'Historical',
  style: 'Colored',
  showTrend: false,

  showInternals: true,
  showInternalBull: 'All',
  internalBullColor: '#089981',
  showInternalBear: 'All',
  internalBearColor: '#f23645',
  internalFilterConfluence: false,
  internalStructureSize: 'Tiny',

  showStructure: true,
  showSwingBull: 'All',
  swingBullColor: '#089981',
  showSwingBear: 'All',
  swingBearColor: '#f23645',
  swingStructureSize: 'Small',
  showSwings: false,
  swingsLength: 50,
  showHighLowSwings: true,

  showInternalOrderBlocks: true,
  internalOrderBlocksSize: 5,
  showSwingOrderBlocks: false,
  swingOrderBlocksSize: 5,
  orderBlockFilter: 'Atr',
  orderBlockMitigation: 'High/Low',
  internalBullishOrderBlockColor: '#3179f5',
  internalBearishOrderBlockColor: '#f77c80',
  swingBullishOrderBlockColor: '#1848cc',
  swingBearishOrderBlockColor: '#b22833',

  showEqualHighsLows: true,
  equalHighsLowsLength: 3,
  equalHighsLowsThreshold: 0.1,
  equalHighsLowsSize: 'Tiny',

  showFairValueGaps: false,
  fairValueGapsThreshold: true,
  fairValueGapsBullColor: '#00ff68',
  fairValueGapsBearColor: '#ff0008',
  fairValueGapsExtend: 1,

  showDailyLevels: false,
  dailyLevelsStyle: 'Solid',
  dailyLevelsColor: '#2157f3',
  showWeeklyLevels: false,
  weeklyLevelsStyle: 'Solid',
  weeklyLevelsColor: '#2157f3',
  showMonthlyLevels: false,
  monthlyLevelsStyle: 'Solid',
  monthlyLevelsColor: '#2157f3',

  showPremiumDiscountZones: false,
  premiumZoneColor: '#f23645',
  equilibriumZoneColor: '#878b94',
  discountZoneColor: '#089981',
};

const BULLISH = 1;
const BEARISH = -1;
const MONO_BULLISH = '#b2b5be';
const MONO_BEARISH = '#5d606b';

function hexToRgba(hex, alpha) {
  const clean = String(hex || '#089981').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return `rgba(8, 153, 129, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function sizeToPx(size) {
  if (size === 'Normal') return 13;
  if (size === 'Small') return 11;
  return 10;
}

function lineDashForStyle(style) {
  if (style === 'Dashed') return [5, 4];
  if (style === 'Dotted') return [2, 3];
  return [];
}

function getBucketKey(unixSec, kind) {
  const d = new Date((unixSec + 19800) * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  if (kind === 'D') return `${y}-${m}-${day}`;
  if (kind === 'M') return `${y}-${m}`;
  // ISO-like week bucket (Monday start)
  const tmp = new Date(Date.UTC(y, d.getUTCMonth(), d.getUTCDate()));
  const dow = (tmp.getUTCDay() + 6) % 7;
  tmp.setUTCDate(tmp.getUTCDate() - dow);
  return `${tmp.getUTCFullYear()}-${String(tmp.getUTCMonth() + 1).padStart(2, '0')}-${String(tmp.getUTCDate()).padStart(2, '0')}`;
}

export function computeSmartMoneyConcepts(bars, userConfig = DEFAULT_SMC_CONFIG) {
  const cfg = { ...DEFAULT_SMC_CONFIG, ...userConfig };
  const nBars = Array.isArray(bars) ? bars.length : 0;
  if (nBars < 15) {
    return {
      structures: [],
      swingLabels: [],
      equalLines: [],
      internalOrderBlocks: [],
      swingOrderBlocks: [],
      fvgs: [],
      mtfLevels: [],
      highLowSwings: null,
      zones: null,
      internalTrendBias: 0,
    };
  }

  const isMono = cfg.style === 'Monochrome';
  const isPresent = cfg.mode === 'Present';
  const swingBullColor = isMono ? MONO_BULLISH : cfg.swingBullColor;
  const swingBearColor = isMono ? MONO_BEARISH : cfg.swingBearColor;
  const internalBullColor = isMono ? MONO_BULLISH : cfg.internalBullColor;
  const internalBearColor = isMono ? MONO_BEARISH : cfg.internalBearColor;

  // ATR(200) & Cumulative Mean Range + parsedHighs/parsedLows
  const trs = new Array(nBars).fill(0);
  const atr200 = new Array(nBars).fill(0);
  const cumMeanRange = new Array(nBars).fill(0);
  const parsedHighs = new Array(nBars).fill(0);
  const parsedLows = new Array(nBars).fill(0);

  let trSum = 0;
  let rmaAtr = 0;
  for (let i = 0; i < nBars; i += 1) {
    const b = bars[i];
    const prevClose = i > 0 ? bars[i - 1].close : b.open;
    const tr = Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose));
    trs[i] = tr;
    trSum += tr;
    cumMeanRange[i] = trSum / (i + 1);

    if (i < 200) {
      rmaAtr = trSum / (i + 1);
    } else {
      rmaAtr = (rmaAtr * 199 + tr) / 200;
    }
    atr200[i] = rmaAtr;

    const volMeasure = cfg.orderBlockFilter === 'Atr' ? atr200[i] : cumMeanRange[i];
    const highVol = (b.high - b.low) >= 2 * volMeasure;
    parsedHighs[i] = highVol ? b.low : b.high;
    parsedLows[i] = highVol ? b.high : b.low;
  }

  // Leg state trackers (Pine leg(size))
  const makeLegTracker = (size) => ({
    size: Math.max(1, Number(size) || 5),
    leg: 0,
    prevLeg: 0,
  });

  const stepLeg = (tracker, i) => {
    const sz = tracker.size;
    tracker.prevLeg = tracker.leg;
    if (i < sz) return 0;
    let highest = -Infinity;
    let lowest = Infinity;
    for (let k = i - sz + 1; k <= i; k += 1) {
      if (bars[k].high > highest) highest = bars[k].high;
      if (bars[k].low < lowest) lowest = bars[k].low;
    }
    if (bars[i - sz].high > highest) tracker.leg = 0; // BEARISH_LEG
    else if (bars[i - sz].low < lowest) tracker.leg = 1; // BULLISH_LEG
    return tracker.leg - tracker.prevLeg;
  };

  const swingPivotH = { currentLevel: NaN, lastLevel: NaN, crossed: false, barTime: 0, barIndex: 0 };
  const swingPivotL = { currentLevel: NaN, lastLevel: NaN, crossed: false, barTime: 0, barIndex: 0 };
  const intPivotH = { currentLevel: NaN, lastLevel: NaN, crossed: false, barTime: 0, barIndex: 0 };
  const intPivotL = { currentLevel: NaN, lastLevel: NaN, crossed: false, barTime: 0, barIndex: 0 };
  const eqPivotH = { currentLevel: NaN, lastLevel: NaN, crossed: false, barTime: 0, barIndex: 0 };
  const eqPivotL = { currentLevel: NaN, lastLevel: NaN, crossed: false, barTime: 0, barIndex: 0 };

  let swingTrend = 0;
  let internalTrend = 0;

  const swingLen = Math.max(10, Number(cfg.swingsLength) || 50);
  const eqLen = Math.max(1, Number(cfg.equalHighsLowsLength) || 3);

  const swingLeg = makeLegTracker(swingLen);
  const intLeg = makeLegTracker(5);
  const eqLeg = makeLegTracker(eqLen);

  const trailing = {
    top: -Infinity,
    bottom: Infinity,
    barTime: bars[0].time,
    barIndex: 0,
    lastTopTime: bars[0].time,
    lastBottomTime: bars[0].time,
  };

  const structures = [];
  const swingLabels = [];
  const equalLines = [];
  const internalOrderBlocks = [];
  const swingOrderBlocks = [];
  const fvgs = [];

  let cumAbsDelta = 0;
  let lastStructureEntry = null;
  let lastSwingLabelEntry = null;
  let lastEqHigh = null;
  let lastEqLow = null;

  const storeOB = (pivot, isInternal, bias, curIdx) => {
    const start = Math.max(0, pivot.barIndex);
    if (curIdx <= start) return;
    let bestIdx = start;
    if (bias === BEARISH) {
      let maxVal = -Infinity;
      for (let k = start; k < curIdx; k += 1) {
        if (parsedHighs[k] > maxVal) {
          maxVal = parsedHighs[k];
          bestIdx = k;
        }
      }
    } else {
      let minVal = Infinity;
      for (let k = start; k < curIdx; k += 1) {
        if (parsedLows[k] < minVal) {
          minVal = parsedLows[k];
          bestIdx = k;
        }
      }
    }
    const ob = {
      barHigh: parsedHighs[bestIdx],
      barLow: parsedLows[bestIdx],
      barTime: bars[bestIdx].time,
      barIndex: bestIdx,
      bias,
      isInternal,
    };
    const arr = isInternal ? internalOrderBlocks : swingOrderBlocks;
    if (arr.length >= 100) arr.pop();
    arr.unshift(ob);
  };

  const shouldShowTag = (filterOpt, tag) =>
    filterOpt === 'All' || (filterOpt === 'BOS' && tag === 'BOS') || (filterOpt === 'CHoCH' && tag === 'CHoCH');

  for (let i = 0; i < nBars; i += 1) {
    const b = bars[i];
    const prevClose = i > 0 ? bars[i - 1].close : b.open;

    // Trailing extremes
    if (b.high >= trailing.top) {
      trailing.top = b.high;
      trailing.lastTopTime = b.time;
    }
    if (b.low <= trailing.bottom) {
      trailing.bottom = b.low;
      trailing.lastBottomTime = b.time;
    }

    // FVG mitigation
    if (cfg.showFairValueGaps && fvgs.length > 0) {
      for (let idx = fvgs.length - 1; idx >= 0; idx -= 1) {
        const g = fvgs[idx];
        if ((b.low < g.bottom && g.bias === BULLISH) || (b.high > g.top && g.bias === BEARISH)) {
          fvgs.splice(idx, 1);
        }
      }
    }

    // 1. Swing structure pivots
    const swingChange = stepLeg(swingLeg, i);
    if (swingChange !== 0) {
      const pIdx = i - swingLen;
      const pBar = bars[pIdx];
      if (swingChange === 1) {
        swingPivotL.lastLevel = swingPivotL.currentLevel;
        swingPivotL.currentLevel = pBar.low;
        swingPivotL.crossed = false;
        swingPivotL.barTime = pBar.time;
        swingPivotL.barIndex = pIdx;

        trailing.bottom = pBar.low;
        trailing.barTime = pBar.time;
        trailing.barIndex = pIdx;
        trailing.lastBottomTime = pBar.time;

        if (cfg.showSwings) {
          const tag = !Number.isFinite(swingPivotL.lastLevel) || pBar.low < swingPivotL.lastLevel ? 'LL' : 'HL';
          const lbl = { time: pBar.time, price: pBar.low, tag, color: swingBullColor, pos: 'bottom' };
          if (isPresent) lastSwingLabelEntry = lbl;
          else swingLabels.push(lbl);
        }
      } else {
        swingPivotH.lastLevel = swingPivotH.currentLevel;
        swingPivotH.currentLevel = pBar.high;
        swingPivotH.crossed = false;
        swingPivotH.barTime = pBar.time;
        swingPivotH.barIndex = pIdx;

        trailing.top = pBar.high;
        trailing.barTime = pBar.time;
        trailing.barIndex = pIdx;
        trailing.lastTopTime = pBar.time;

        if (cfg.showSwings) {
          const tag = !Number.isFinite(swingPivotH.lastLevel) || pBar.high > swingPivotH.lastLevel ? 'HH' : 'LH';
          const lbl = { time: pBar.time, price: pBar.high, tag, color: swingBearColor, pos: 'top' };
          if (isPresent) lastSwingLabelEntry = lbl;
          else swingLabels.push(lbl);
        }
      }
    }

    // 2. Internal structure pivots (size = 5)
    const intChange = stepLeg(intLeg, i);
    if (intChange !== 0) {
      const pIdx = i - 5;
      const pBar = bars[pIdx];
      if (intChange === 1) {
        intPivotL.lastLevel = intPivotL.currentLevel;
        intPivotL.currentLevel = pBar.low;
        intPivotL.crossed = false;
        intPivotL.barTime = pBar.time;
        intPivotL.barIndex = pIdx;
      } else {
        intPivotH.lastLevel = intPivotH.currentLevel;
        intPivotH.currentLevel = pBar.high;
        intPivotH.crossed = false;
        intPivotH.barTime = pBar.time;
        intPivotH.barIndex = pIdx;
      }
    }

    // 3. Equal Highs / Lows
    if (cfg.showEqualHighsLows) {
      const eqChange = stepLeg(eqLeg, i);
      if (eqChange !== 0) {
        const pIdx = i - eqLen;
        const pBar = bars[pIdx];
        const thresh = (Number(cfg.equalHighsLowsThreshold) || 0.1) * atr200[i];
        if (eqChange === 1) {
          if (Number.isFinite(eqPivotL.currentLevel) && Math.abs(eqPivotL.currentLevel - pBar.low) < thresh) {
            const eq = {
              t1: eqPivotL.barTime,
              p1: eqPivotL.currentLevel,
              t2: pBar.time,
              p2: pBar.low,
              midIdx: Math.round(0.5 * (eqPivotL.barIndex + pIdx)),
              tag: 'EQL',
              color: swingBullColor,
              pos: 'bottom',
            };
            if (isPresent) lastEqLow = eq;
            else equalLines.push(eq);
          }
          eqPivotL.lastLevel = eqPivotL.currentLevel;
          eqPivotL.currentLevel = pBar.low;
          eqPivotL.barTime = pBar.time;
          eqPivotL.barIndex = pIdx;
        } else {
          if (Number.isFinite(eqPivotH.currentLevel) && Math.abs(eqPivotH.currentLevel - pBar.high) < thresh) {
            const eq = {
              t1: eqPivotH.barTime,
              p1: eqPivotH.currentLevel,
              t2: pBar.time,
              p2: pBar.high,
              midIdx: Math.round(0.5 * (eqPivotH.barIndex + pIdx)),
              tag: 'EQH',
              color: swingBearColor,
              pos: 'top',
            };
            if (isPresent) lastEqHigh = eq;
            else equalLines.push(eq);
          }
          eqPivotH.lastLevel = eqPivotH.currentLevel;
          eqPivotH.currentLevel = pBar.high;
          eqPivotH.barTime = pBar.time;
          eqPivotH.barIndex = pIdx;
        }
      }
    }

    // 4. Display Internal Structure
    if (cfg.showInternals || cfg.showInternalOrderBlocks || cfg.showTrend) {
      let bullBar = true;
      let bearBar = true;
      if (cfg.internalFilterConfluence) {
        bullBar = b.high - Math.max(b.close, b.open) > Math.min(b.close, b.open - b.low);
        bearBar = b.high - Math.max(b.close, b.open) < Math.min(b.close, b.open - b.low);
      }

      if (
        Number.isFinite(intPivotH.currentLevel) &&
        !intPivotH.crossed &&
        prevClose <= intPivotH.currentLevel &&
        b.close > intPivotH.currentLevel &&
        intPivotH.currentLevel !== swingPivotH.currentLevel &&
        bullBar
      ) {
        const tag = internalTrend === BEARISH ? 'CHoCH' : 'BOS';
        intPivotH.crossed = true;
        internalTrend = BULLISH;
        if (cfg.showInternals && shouldShowTag(cfg.showInternalBull, tag)) {
          const entry = {
            t1: intPivotH.barTime,
            t2: b.time,
            midIdx: Math.round(0.5 * (intPivotH.barIndex + i)),
            price: intPivotH.currentLevel,
            tag,
            color: internalBullColor,
            isInternal: true,
            pos: 'top',
          };
          if (isPresent) lastStructureEntry = entry;
          else structures.push(entry);
        }
        if (cfg.showInternalOrderBlocks) storeOB(intPivotH, true, BULLISH, i);
      }

      if (
        Number.isFinite(intPivotL.currentLevel) &&
        !intPivotL.crossed &&
        prevClose >= intPivotL.currentLevel &&
        b.close < intPivotL.currentLevel &&
        intPivotL.currentLevel !== swingPivotL.currentLevel &&
        bearBar
      ) {
        const tag = internalTrend === BULLISH ? 'CHoCH' : 'BOS';
        intPivotL.crossed = true;
        internalTrend = BEARISH;
        if (cfg.showInternals && shouldShowTag(cfg.showInternalBear, tag)) {
          const entry = {
            t1: intPivotL.barTime,
            t2: b.time,
            midIdx: Math.round(0.5 * (intPivotL.barIndex + i)),
            price: intPivotL.currentLevel,
            tag,
            color: internalBearColor,
            isInternal: true,
            pos: 'bottom',
          };
          if (isPresent) lastStructureEntry = entry;
          else structures.push(entry);
        }
        if (cfg.showInternalOrderBlocks) storeOB(intPivotL, true, BEARISH, i);
      }
    }

    // 5. Display Swing Structure
    if (cfg.showStructure || cfg.showSwingOrderBlocks || cfg.showHighLowSwings) {
      if (
        Number.isFinite(swingPivotH.currentLevel) &&
        !swingPivotH.crossed &&
        prevClose <= swingPivotH.currentLevel &&
        b.close > swingPivotH.currentLevel
      ) {
        const tag = swingTrend === BEARISH ? 'CHoCH' : 'BOS';
        swingPivotH.crossed = true;
        swingTrend = BULLISH;
        if (cfg.showStructure && shouldShowTag(cfg.showSwingBull, tag)) {
          const entry = {
            t1: swingPivotH.barTime,
            t2: b.time,
            midIdx: Math.round(0.5 * (swingPivotH.barIndex + i)),
            price: swingPivotH.currentLevel,
            tag,
            color: swingBullColor,
            isInternal: false,
            pos: 'top',
          };
          if (isPresent) lastStructureEntry = entry;
          else structures.push(entry);
        }
        if (cfg.showSwingOrderBlocks) storeOB(swingPivotH, false, BULLISH, i);
      }

      if (
        Number.isFinite(swingPivotL.currentLevel) &&
        !swingPivotL.crossed &&
        prevClose >= swingPivotL.currentLevel &&
        b.close < swingPivotL.currentLevel
      ) {
        const tag = swingTrend === BULLISH ? 'CHoCH' : 'BOS';
        swingPivotL.crossed = true;
        swingTrend = BEARISH;
        if (cfg.showStructure && shouldShowTag(cfg.showSwingBear, tag)) {
          const entry = {
            t1: swingPivotL.barTime,
            t2: b.time,
            midIdx: Math.round(0.5 * (swingPivotL.barIndex + i)),
            price: swingPivotL.currentLevel,
            tag,
            color: swingBearColor,
            isInternal: false,
            pos: 'bottom',
          };
          if (isPresent) lastStructureEntry = entry;
          else structures.push(entry);
        }
        if (cfg.showSwingOrderBlocks) storeOB(swingPivotL, false, BEARISH, i);
      }
    }

    // 6. Mitigate Order Blocks
    const bearMit = cfg.orderBlockMitigation === 'Close' ? b.close : b.high;
    const bullMit = cfg.orderBlockMitigation === 'Close' ? b.close : b.low;

    if (cfg.showInternalOrderBlocks) {
      for (let idx = internalOrderBlocks.length - 1; idx >= 0; idx -= 1) {
        const ob = internalOrderBlocks[idx];
        if ((bearMit > ob.barHigh && ob.bias === BEARISH) || (bullMit < ob.barLow && ob.bias === BULLISH)) {
          internalOrderBlocks.splice(idx, 1);
        }
      }
    }
    if (cfg.showSwingOrderBlocks) {
      for (let idx = swingOrderBlocks.length - 1; idx >= 0; idx -= 1) {
        const ob = swingOrderBlocks[idx];
        if ((bearMit > ob.barHigh && ob.bias === BEARISH) || (bullMit < ob.barLow && ob.bias === BULLISH)) {
          swingOrderBlocks.splice(idx, 1);
        }
      }
    }

    // 7. Fair Value Gaps (chart TF)
    if (cfg.showFairValueGaps && i >= 2) {
      const b1 = bars[i - 1];
      const b2 = bars[i - 2];
      const barDeltaPct = b1.open !== 0 ? (b1.close - b1.open) / (b1.open * 100) : 0;
      cumAbsDelta += Math.abs(barDeltaPct);
      const threshold = cfg.fairValueGapsThreshold ? (cumAbsDelta / (i + 1)) * 2 : 0;

      if (b.low > b2.high && b1.close > b2.high && barDeltaPct > threshold) {
        fvgs.unshift({
          top: b.low,
          bottom: b2.high,
          bias: BULLISH,
          leftTime: b1.time,
          rightIdx: i + Math.max(0, Number(cfg.fairValueGapsExtend) || 0),
        });
      }
      if (b.high < b2.low && b1.close < b2.low && -barDeltaPct > threshold) {
        fvgs.unshift({
          top: b2.low,
          bottom: b.high,
          bias: BEARISH,
          leftTime: b1.time,
          rightIdx: i + Math.max(0, Number(cfg.fairValueGapsExtend) || 0),
        });
      }
    }
  }

  if (isPresent) {
    if (lastStructureEntry) structures.push(lastStructureEntry);
    if (lastSwingLabelEntry) swingLabels.push(lastSwingLabelEntry);
    if (lastEqHigh) equalLines.push(lastEqHigh);
    if (lastEqLow) equalLines.push(lastEqLow);
  }

  // MTF Highs & Lows (Daily / Weekly / Monthly)
  const mtfLevels = [];
  const collectMtf = (kind, labelPrefix, style, color) => {
    const buckets = [];
    let curKey = null;
    let curBucket = null;
    for (let i = 0; i < nBars; i += 1) {
      const b = bars[i];
      const k = getBucketKey(b.time, kind);
      if (k !== curKey) {
        curKey = k;
        curBucket = { high: b.high, highTime: b.time, low: b.low, lowTime: b.time };
        buckets.push(curBucket);
      } else {
        if (b.high >= curBucket.high) {
          curBucket.high = b.high;
          curBucket.highTime = b.time;
        }
        if (b.low <= curBucket.low) {
          curBucket.low = b.low;
          curBucket.lowTime = b.time;
        }
      }
    }
    const target = buckets.length >= 2 ? buckets[buckets.length - 2] : buckets[0];
    if (target) {
      mtfLevels.push({
        top: target.high,
        topTime: target.highTime,
        topLabel: `P${labelPrefix}H`,
        bottom: target.low,
        bottomTime: target.lowTime,
        bottomLabel: `P${labelPrefix}L`,
        style,
        color,
      });
    }
  };

  if (cfg.showDailyLevels) collectMtf('D', 'D', cfg.dailyLevelsStyle, cfg.dailyLevelsColor);
  if (cfg.showWeeklyLevels) collectMtf('W', 'W', cfg.weeklyLevelsStyle, cfg.weeklyLevelsColor);
  if (cfg.showMonthlyLevels) collectMtf('M', 'M', cfg.monthlyLevelsStyle, cfg.monthlyLevelsColor);

  const highLowSwings = cfg.showHighLowSwings
    ? {
        top: trailing.top,
        lastTopTime: trailing.lastTopTime,
        topLabel: swingTrend === BEARISH ? 'Strong High' : 'Weak High',
        topColor: swingBearColor,
        bottom: trailing.bottom,
        lastBottomTime: trailing.lastBottomTime,
        bottomLabel: swingTrend === BULLISH ? 'Strong Low' : 'Weak Low',
        bottomColor: swingBullColor,
      }
    : null;

  const zones = cfg.showPremiumDiscountZones
    ? {
        top: trailing.top,
        bottom: trailing.bottom,
        barTime: trailing.barTime,
        barIndex: trailing.barIndex,
        premiumColor: isMono ? MONO_BEARISH : cfg.premiumZoneColor,
        equilibriumColor: cfg.equilibriumZoneColor,
        discountColor: isMono ? MONO_BULLISH : cfg.discountZoneColor,
      }
    : null;

  return {
    structures,
    swingLabels,
    equalLines,
    internalOrderBlocks: internalOrderBlocks.slice(0, Math.max(1, Number(cfg.internalOrderBlocksSize) || 5)),
    swingOrderBlocks: swingOrderBlocks.slice(0, Math.max(1, Number(cfg.swingOrderBlocksSize) || 5)),
    fvgs,
    mtfLevels,
    highLowSwings,
    zones,
    internalTrendBias: internalTrend,
  };
}

class SmartMoneyConceptsRenderer {
  constructor(source) {
    this._source = source;
  }

  draw(target) {
    const { visible, chart, series, bars, data, config } = this._source;
    if (!visible || !chart || !series || !bars.length || !data) return;

    const timeScale = chart.timeScale();
    const lastIdx = bars.length - 1;
    const lastX = timeScale.timeToCoordinate(bars[lastIdx].time);
    const prevX = lastIdx > 0 ? timeScale.timeToCoordinate(bars[lastIdx - 1].time) : null;
    const barStep =
      lastX !== null && prevX !== null && lastX > prevX
        ? lastX - prevX
        : timeScale.options().barSpacing || 8;

    const xForIndexOrTime = (idx, time) => {
      if (idx >= 0 && idx < bars.length) {
        return timeScale.timeToCoordinate(bars[idx].time);
      }
      if (time != null) {
        const c = timeScale.timeToCoordinate(time);
        if (c !== null) return c;
      }
      if (lastX !== null && idx > lastIdx) {
        return lastX + (idx - lastIdx) * barStep;
      }
      return null;
    };

    target.useBitmapCoordinateSpace((scope) => {
      const ctx = scope.context;
      const ratio = scope.horizontalPixelRatio;
      const vRatio = scope.verticalPixelRatio;
      const isMono = config.style === 'Monochrome';
      const rightExtendX = lastX !== null ? (lastX + 20 * barStep) * ratio : scope.bitmapSize.width;
      const lastBarX = lastX !== null ? lastX * ratio : scope.bitmapSize.width;

      ctx.save();

      // 1. Premium / Discount / Equilibrium Zones
      if (data.zones) {
        const z = data.zones;
        const x1Raw = timeScale.timeToCoordinate(z.barTime);
        if (x1Raw !== null && Number.isFinite(z.top) && Number.isFinite(z.bottom)) {
          const x1 = x1Raw * ratio;
          const x2 = Math.max(x1, lastBarX);
          const drawBand = (topP, btmP, color, label, lblIdx, lblPos) => {
            const y1 = series.priceToCoordinate(topP);
            const y2 = series.priceToCoordinate(btmP);
            if (y1 === null || y2 === null) return;
            const py1 = y1 * vRatio;
            const py2 = y2 * vRatio;
            ctx.fillStyle = hexToRgba(color, 0.2);
            ctx.fillRect(x1, Math.min(py1, py2), x2 - x1, Math.abs(py2 - py1));

            const lxRaw = xForIndexOrTime(lblIdx);
            if (lxRaw !== null) {
              ctx.font = `500 ${11 * vRatio}px Inter, -apple-system, sans-serif`;
              ctx.fillStyle = color;
              ctx.textAlign = lblPos === 'left' ? 'left' : 'center';
              ctx.textBaseline = lblPos === 'top' ? 'bottom' : lblPos === 'bottom' ? 'top' : 'middle';
              const ly = lblPos === 'top' ? py1 - 3 * vRatio : lblPos === 'bottom' ? py2 + 3 * vRatio : (py1 + py2) / 2;
              ctx.fillText(label, lxRaw * ratio + (lblPos === 'left' ? 4 * ratio : 0), ly);
            }
          };

          const eq = (z.top + z.bottom) / 2;
          const midIdx = Math.round(0.5 * (z.barIndex + lastIdx));
          drawBand(z.top, 0.95 * z.top + 0.05 * z.bottom, z.premiumColor, 'Premium', midIdx, 'top');
          drawBand(
            0.525 * z.top + 0.475 * z.bottom,
            0.525 * z.bottom + 0.475 * z.top,
            z.equilibriumColor,
            'Equilibrium',
            lastIdx,
            'left',
          );
          drawBand(0.95 * z.bottom + 0.05 * z.top, z.bottom, z.discountColor, 'Discount', midIdx, 'bottom');
          void eq;
        }
      }

      // 2. Fair Value Gaps
      if (config.showFairValueGaps && data.fvgs.length) {
        const bullBg = hexToRgba(isMono ? MONO_BULLISH : config.fairValueGapsBullColor, 0.3);
        const bearBg = hexToRgba(isMono ? MONO_BEARISH : config.fairValueGapsBearColor, 0.3);
        for (const g of data.fvgs) {
          const x1Raw = timeScale.timeToCoordinate(g.leftTime);
          const x2Raw = xForIndexOrTime(g.rightIdx);
          const yTop = series.priceToCoordinate(g.top);
          const yBtm = series.priceToCoordinate(g.bottom);
          if (x1Raw === null || x2Raw === null || yTop === null || yBtm === null) continue;
          const x1 = x1Raw * ratio;
          const x2 = Math.max(x1 + 2 * ratio, x2Raw * ratio);
          const pyTop = yTop * vRatio;
          const pyBtm = yBtm * vRatio;
          ctx.fillStyle = g.bias === BULLISH ? bullBg : bearBg;
          ctx.fillRect(x1, Math.min(pyTop, pyBtm), x2 - x1, Math.abs(pyBtm - pyTop));
        }
      }

      // 3. Order Blocks (Internal & Swing)
      const renderOBList = (list, isInternal) => {
        for (const ob of list) {
          const x1Raw = timeScale.timeToCoordinate(ob.barTime);
          const yTop = series.priceToCoordinate(ob.barHigh);
          const yBtm = series.priceToCoordinate(ob.barLow);
          if (x1Raw === null || yTop === null || yBtm === null) continue;
          const x1 = x1Raw * ratio;
          const x2 = Math.max(x1, rightExtendX);
          const pyTop = yTop * vRatio;
          const pyBtm = yBtm * vRatio;

          let rawColor;
          if (isMono) {
            rawColor = ob.bias === BEARISH ? MONO_BEARISH : MONO_BULLISH;
          } else if (isInternal) {
            rawColor = ob.bias === BEARISH ? config.internalBearishOrderBlockColor : config.internalBullishOrderBlockColor;
          } else {
            rawColor = ob.bias === BEARISH ? config.swingBearishOrderBlockColor : config.swingBullishOrderBlockColor;
          }

          ctx.fillStyle = hexToRgba(rawColor, 0.2);
          ctx.fillRect(x1, Math.min(pyTop, pyBtm), x2 - x1, Math.abs(pyBtm - pyTop));
          if (!isInternal) {
            ctx.strokeStyle = hexToRgba(rawColor, 0.55);
            ctx.lineWidth = 1 * ratio;
            ctx.strokeRect(x1, Math.min(pyTop, pyBtm), x2 - x1, Math.abs(pyBtm - pyTop));
          }
        }
      };
      if (config.showInternalOrderBlocks) renderOBList(data.internalOrderBlocks, true);
      if (config.showSwingOrderBlocks) renderOBList(data.swingOrderBlocks, false);

      // 4. Structures (BOS / CHoCH)
      for (const st of data.structures) {
        const x1Raw = timeScale.timeToCoordinate(st.t1);
        const x2Raw = timeScale.timeToCoordinate(st.t2);
        const yRaw = series.priceToCoordinate(st.price);
        if (x1Raw === null || x2Raw === null || yRaw === null) continue;

        const x1 = x1Raw * ratio;
        const x2 = x2Raw * ratio;
        const py = Math.round(yRaw * vRatio) + 0.5;

        ctx.strokeStyle = st.color;
        ctx.lineWidth = 1 * ratio;
        ctx.setLineDash(st.isInternal ? [4 * ratio, 3 * ratio] : []);
        ctx.beginPath();
        ctx.moveTo(x1, py);
        ctx.lineTo(x2, py);
        ctx.stroke();
        ctx.setLineDash([]);

        const fontSize = sizeToPx(st.isInternal ? config.internalStructureSize : config.swingStructureSize) * vRatio;
        ctx.font = `600 ${fontSize}px Inter, -apple-system, sans-serif`;
        ctx.fillStyle = st.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = st.pos === 'top' ? 'bottom' : 'top';
        ctx.fillText(st.tag, (x1 + x2) / 2, st.pos === 'top' ? py - 3 * vRatio : py + 3 * vRatio);
      }

      // 5. Equal Highs / Lows
      for (const eq of data.equalLines) {
        const x1Raw = timeScale.timeToCoordinate(eq.t1);
        const x2Raw = timeScale.timeToCoordinate(eq.t2);
        const y1Raw = series.priceToCoordinate(eq.p1);
        const y2Raw = series.priceToCoordinate(eq.p2);
        if (x1Raw === null || x2Raw === null || y1Raw === null || y2Raw === null) continue;

        ctx.strokeStyle = eq.color;
        ctx.lineWidth = 1 * ratio;
        ctx.setLineDash([2 * ratio, 3 * ratio]);
        ctx.beginPath();
        ctx.moveTo(x1Raw * ratio, y1Raw * vRatio);
        ctx.lineTo(x2Raw * ratio, y2Raw * vRatio);
        ctx.stroke();
        ctx.setLineDash([]);

        const fontSize = sizeToPx(config.equalHighsLowsSize) * vRatio;
        ctx.font = `600 ${fontSize}px Inter, -apple-system, sans-serif`;
        ctx.fillStyle = eq.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = eq.pos === 'top' ? 'bottom' : 'top';
        ctx.fillText(eq.tag, ((x1Raw + x2Raw) / 2) * ratio, y2Raw * vRatio + (eq.pos === 'top' ? -3 : 3) * vRatio);
      }

      // 6. Swing Labels (HH / LH / LL / HL)
      for (const lbl of data.swingLabels) {
        const xRaw = timeScale.timeToCoordinate(lbl.time);
        const yRaw = series.priceToCoordinate(lbl.price);
        if (xRaw === null || yRaw === null) continue;
        ctx.font = `600 ${11 * vRatio}px Inter, -apple-system, sans-serif`;
        ctx.fillStyle = lbl.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = lbl.pos === 'top' ? 'bottom' : 'top';
        ctx.fillText(lbl.tag, xRaw * ratio, yRaw * vRatio + (lbl.pos === 'top' ? -4 : 4) * vRatio);
      }

      // 7. Strong/Weak High & Low
      if (data.highLowSwings) {
        const hl = data.highLowSwings;
        const drawHL = (time, price, label, color, pos) => {
          const x1Raw = timeScale.timeToCoordinate(time);
          const yRaw = series.priceToCoordinate(price);
          if (x1Raw === null || yRaw === null) return;
          const x1 = x1Raw * ratio;
          const py = Math.round(yRaw * vRatio) + 0.5;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1 * ratio;
          ctx.beginPath();
          ctx.moveTo(x1, py);
          ctx.lineTo(rightExtendX, py);
          ctx.stroke();

          ctx.font = `600 ${10 * vRatio}px Inter, -apple-system, sans-serif`;
          ctx.fillStyle = color;
          ctx.textAlign = 'right';
          ctx.textBaseline = pos === 'top' ? 'bottom' : 'top';
          ctx.fillText(label, rightExtendX, pos === 'top' ? py - 3 * vRatio : py + 3 * vRatio);
        };
        drawHL(hl.lastTopTime, hl.top, hl.topLabel, hl.topColor, 'top');
        drawHL(hl.lastBottomTime, hl.bottom, hl.bottomLabel, hl.bottomColor, 'bottom');
      }

      // 8. MTF Highs & Lows (PDH/PDL, PWH/PWL, PMH/PML)
      for (const lvl of data.mtfLevels) {
        const drawLvl = (time, price, text) => {
          const x1Raw = timeScale.timeToCoordinate(time);
          const yRaw = series.priceToCoordinate(price);
          if (x1Raw === null || yRaw === null) return;
          const x1 = x1Raw * ratio;
          const py = Math.round(yRaw * vRatio) + 0.5;
          ctx.strokeStyle = lvl.color;
          ctx.lineWidth = 1 * ratio;
          ctx.setLineDash(lineDashForStyle(lvl.style).map((v) => v * ratio));
          ctx.beginPath();
          ctx.moveTo(x1, py);
          ctx.lineTo(rightExtendX, py);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.font = `600 ${11 * vRatio}px Inter, -apple-system, sans-serif`;
          ctx.fillStyle = lvl.color;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, rightExtendX + 4 * ratio, py);
        };
        drawLvl(lvl.topTime, lvl.top, lvl.topLabel);
        drawLvl(lvl.bottomTime, lvl.bottom, lvl.bottomLabel);
      }

      ctx.restore();
    });
  }
}

class SmartMoneyConceptsPaneView {
  constructor(source) {
    this._renderer = new SmartMoneyConceptsRenderer(source);
  }

  zOrder() {
    return 'bottom';
  }

  renderer() {
    return this._renderer;
  }
}

export class SmartMoneyConceptsPrimitive {
  constructor(initialConfig = DEFAULT_SMC_CONFIG) {
    this.chart = null;
    this.series = null;
    this.visible = false;
    this.bars = [];
    this.config = { ...DEFAULT_SMC_CONFIG, ...initialConfig };
    this.data = null;
    this._requestUpdate = null;
    this._paneView = new SmartMoneyConceptsPaneView(this);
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
    this.config = { ...DEFAULT_SMC_CONFIG, ...nextConfig };
    this.data = this.visible ? computeSmartMoneyConcepts(this.bars, this.config) : null;
    this.refresh();
  }

  setBars(bars) {
    this.bars = bars;
    this.data = this.visible ? computeSmartMoneyConcepts(bars, this.config) : null;
    this.refresh();
  }

  setVisible(visible) {
    this.visible = visible;
    this.data = visible ? computeSmartMoneyConcepts(this.bars, this.config) : null;
    this.refresh();
  }

  refresh() {
    this._requestUpdate?.();
  }
}
