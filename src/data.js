export const TIMEFRAME_SECONDS = {
  '5s': 5,
  '10s': 10,
  '15s': 15,
  '30s': 30,
  '45s': 45,
  '1m': 60,
  '2m': 120,
  '3m': 180,
  '5m': 300,
  '10m': 600,
  '15m': 900,
  '30m': 1800,
  '45m': 2700,
  '1H': 3600,
  '2H': 7200,
  '3H': 10800,
  '4H': 14400,
  '1D': 86400,
  '1W': 604800,
  '1M': 2592000,
};

export function calculateSMA(bars, period) {
  const result = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i += 1) {
    sum += bars[i].close;
    if (i >= period) {
      sum -= bars[i - period].close;
    }
    if (i >= period - 1) {
      result.push({
        time: bars[i].time,
        value: Number((sum / period).toFixed(4)),
      });
    }
  }
  return result;
}

export function calculateEMA(bars, period) {
  if (bars.length < period) return [];
  const k = 2 / (period + 1);
  const result = [];

  let sum = 0;
  for (let i = 0; i < period; i += 1) {
    sum += bars[i].close;
  }
  let ema = sum / period;
  result.push({ time: bars[period - 1].time, value: Number(ema.toFixed(4)) });

  for (let i = period; i < bars.length; i += 1) {
    ema = bars[i].close * k + ema * (1 - k);
    result.push({ time: bars[i].time, value: Number(ema.toFixed(4)) });
  }
  return result;
}

export function calculateBollingerBands(bars, period = 20, mult = 2) {
  const upper = [];
  const basis = [];
  const lower = [];
  if (bars.length < period) return { upper, basis, lower };

  for (let i = period - 1; i < bars.length; i += 1) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      sum += bars[j].close;
    }
    const mean = sum / period;
    let sqSum = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      const diff = bars[j].close - mean;
      sqSum += diff * diff;
    }
    const sd = Math.sqrt(sqSum / period);
    const time = bars[i].time;
    basis.push({ time, value: Number(mean.toFixed(4)) });
    upper.push({ time, value: Number((mean + mult * sd).toFixed(4)) });
    lower.push({ time, value: Number((mean - mult * sd).toFixed(4)) });
  }
  return { upper, basis, lower };
}

export function calculateVWAP(bars) {
  const result = [];
  let cumPV = 0;
  let cumVol = 0;
  let currentDay = null;

  for (const bar of bars) {
    const day = new Date(bar.time * 1000).toISOString().slice(0, 10);
    if (day !== currentDay) {
      currentDay = day;
      cumPV = 0;
      cumVol = 0;
    }
    const typical = (bar.high + bar.low + bar.close) / 3;
    const vol = bar.volume > 0 ? bar.volume : 1;
    cumPV += typical * vol;
    cumVol += vol;
    result.push({
      time: bar.time,
      value: Number((cumPV / cumVol).toFixed(4)),
    });
  }
  return result;
}
