export const TIMEFRAME_SECONDS = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1H': 3600,
  '4H': 14400,
  '1D': 86400,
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
