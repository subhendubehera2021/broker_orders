import { getBreakoutMoveAnalysis } from "./deltaexchange-breakout-summary.js";

const configurationStatus = document.querySelector("#configuration-status");
const authenticationStatus = document.querySelector("#authentication-status");
const authMessage = document.querySelector("#auth-message");
const testAuthButton = document.querySelector("#test-auth-button");
const deltaApiKeyInput = document.querySelector("#delta-api-key");
const deltaApiSecretInput = document.querySelector("#delta-api-secret");
const loadCandlesButton = document.querySelector("#load-candles-button");
const candlesTitle = document.querySelector("#candles-title");
const candleIntervalButtons = [...document.querySelectorAll(".candle-interval-button")];
const candlesStatus = document.querySelector("#candles-status");
const candlesRange = document.querySelector("#candles-range");
const candlesEmpty = document.querySelector("#candles-empty");
const candlesTableWrap = document.querySelector("#candles-table-wrap");
const candlesTableBody = document.querySelector("#candles-table-body");
const liquidityStatus = document.querySelector("#liquidity-status");
const liquidityDescription = document.querySelector("#liquidity-description");
const liquidityEmpty = document.querySelector("#liquidity-empty");
const liquidityTableWrap = document.querySelector("#liquidity-table-wrap");
const liquidityTableBody = document.querySelector("#liquidity-table-body");
const breakoutStatus = document.querySelector("#breakout-status");
const breakoutEmpty = document.querySelector("#breakout-empty");
const breakoutsTableWrap = document.querySelector("#breakouts-table-wrap");
const breakoutsTableBody = document.querySelector("#breakouts-table-body");
const breakoutSelect = document.querySelector("#breakout-select");
const breakoutChartSummary = document.querySelector("#breakout-chart-summary");
const breakoutChartEmpty = document.querySelector("#breakout-chart-empty");
const breakoutChartWrap = document.querySelector("#breakout-chart-wrap");
const breakoutChartContainer = document.querySelector("#breakout-chart");
const breakoutDailyStatus = document.querySelector("#breakout-daily-status");
const breakoutDailyEmpty = document.querySelector("#breakout-daily-empty");
const breakoutRangeLabel = document.querySelector("#breakout-range-label");
const backtestDateFromInput = document.querySelector("#backtest-date-from");
const backtestDateToInput = document.querySelector("#backtest-date-to");
const loadBacktestDateButton = document.querySelector("#load-backtest-date");
const quickRangeButtons = [...document.querySelectorAll(".quick-range-button")];
const pivotLookbackSelect = document.querySelector("#pivot-lookback");
const dailyMoveChart = document.querySelector("#daily-move-chart");
const dailyMoveDetails = document.querySelector("#daily-move-details");
const dailyChartOlderButton = document.querySelector("#daily-chart-older");
const dailyChartNewerButton = document.querySelector("#daily-chart-newer");
const localDateTimeFormatter = new Intl.DateTimeFormat(navigator.language, {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});
const localSessionDateFormatter = new Intl.DateTimeFormat(navigator.language, {
  weekday: "short",
  month: "short",
  day: "numeric",
});
let breakoutEvents = [];
let breakoutCandles = [];
let breakoutChart;
let breakoutCandleSeries;
let breakoutLevelLine;
let breakoutStopLine;
let dailyMoveChartInstance;
let serverCredentialsConfigured = false;
let isTestingAuthentication = false;
let dailyMoveSeries;
let dailyMovePointDetails = new Map();
let dailyMovePointCount = 0;
let dailyMoveSessionLineLayer;
let dailyMoveSessionBoundaries = [];
let dailyMoveCountsByDate = new Map();
let dailyMoveChartTimesByDate = new Map();
let dailyMoveRangeStartTime;
let isHistoricalBacktest = false;
let selectedBreakoutDays = 3;
let selectedResolution = "1m";
let selectedPivotLookback = 5;

function getLocalDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getLocalDateRange(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new Error("Choose a valid backtest date.");
  }
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const start = new Date(year, month - 1, day);
  if (
    start.getFullYear() !== year ||
    start.getMonth() !== month - 1 ||
    start.getDate() !== day
  ) {
    throw new Error("Choose a valid backtest date.");
  }
  const end = new Date(year, month - 1, day + 1);
  return {
    start: Math.floor(start.getTime() / 1000),
    end: Math.floor(end.getTime() / 1000),
  };
}

function getLocalDateSpan(fromValue, toValue) {
  const from = getLocalDateRange(fromValue);
  const to = getLocalDateRange(toValue);
  const [fromYear, fromMonth, fromDay] = fromValue.split("-").map(Number);
  const [toYear, toMonth, toDay] = toValue.split("-").map(Number);
  const calendarDays = (
    Date.UTC(toYear, toMonth - 1, toDay) -
    Date.UTC(fromYear, fromMonth - 1, fromDay)
  ) / (24 * 60 * 60 * 1000) + 1;

  if (calendarDays < 1) {
    throw new Error("The From date must be on or before the To date.");
  }
  if (calendarDays > 30) {
    throw new Error("Choose a date range of 30 days or less.");
  }
  return { start: from.start, end: to.end };
}

function synchronizeBacktestDateInputs(changedInput) {
  if (
    changedInput === backtestDateFromInput &&
    backtestDateToInput.value &&
    backtestDateToInput.value < backtestDateFromInput.value
  ) {
    backtestDateToInput.value = backtestDateFromInput.value;
  } else if (
    changedInput === backtestDateToInput &&
    backtestDateFromInput.value &&
    backtestDateFromInput.value > backtestDateToInput.value
  ) {
    backtestDateFromInput.value = backtestDateToInput.value;
  }
  backtestDateFromInput.max = backtestDateToInput.value || getLocalDateString();
  backtestDateToInput.min = backtestDateFromInput.value;
}

function getLocalSessionBoundaries(startTime, endTime) {
  const firstDate = new Date(startTime * 1000);
  const boundary = new Date(
    firstDate.getFullYear(),
    firstDate.getMonth(),
    firstDate.getDate() + 1,
  );
  const boundaries = [];
  while (boundary.getTime() / 1000 < endTime) {
    boundaries.push(Math.floor(boundary.getTime() / 1000));
    boundary.setDate(boundary.getDate() + 1);
  }
  return boundaries;
}

function formatResolution(resolution) {
  const minutes = Number.parseInt(resolution, 10);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

function setSelectedResolution(resolution) {
  selectedResolution = resolution;
  candlesTitle.textContent = `BTCUSD.P · ${formatResolution(resolution)}`;
  for (const button of candleIntervalButtons) {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.resolution === selectedResolution),
    );
  }
}

function setCandleIntervalButtonsDisabled(disabled) {
  for (const button of candleIntervalButtons) {
    button.disabled = disabled;
  }
}

function setSelectedPivotLookback(pivotLookback) {
  selectedPivotLookback = pivotLookback;
  pivotLookbackSelect.value = String(pivotLookback);
  liquidityDescription.textContent =
    `Confirmed swing highs and lows from the past 24 hours, using a ` +
    `${pivotLookback}-candle pivot lookback.`;
}

async function readResponse(response) {
  let payload;
  try {
    payload = await response.json();
  } catch (cause) {
    throw new Error("The server returned an invalid response.", { cause });
  }

  if (!response.ok) {
    throw new Error(payload.error ?? `Request failed with HTTP ${response.status}.`);
  }
  return payload;
}

function updateTestAuthButton() {
  const hasApiKey = deltaApiKeyInput.value.trim().length > 0;
  const hasApiSecret = deltaApiSecretInput.value.trim().length > 0;
  const hasBrowserCredentials = hasApiKey && hasApiSecret;
  const hasPartialBrowserCredentials = hasApiKey !== hasApiSecret;
  testAuthButton.disabled =
    isTestingAuthentication ||
    hasPartialBrowserCredentials ||
    (!hasBrowserCredentials && !serverCredentialsConfigured);
}

async function loadConfigurationStatus() {
  configurationStatus.textContent = "Checking configuration";
  configurationStatus.dataset.state = "";

  try {
    const response = await fetch("/api/deltaexchange/auth/status");
    const status = await readResponse(response);
    serverCredentialsConfigured = status.configured;
    configurationStatus.textContent = status.configured
      ? "Credentials configured"
      : "Credentials not configured";
    configurationStatus.dataset.state = status.configured ? "success" : "error";
    authMessage.textContent = status.configured
      ? "Production API credentials are available to the server."
      : "Enter both credentials below for a one-time test, or configure them on the server.";
  } catch (error) {
    serverCredentialsConfigured = false;
    configurationStatus.textContent = "Status unavailable";
    configurationStatus.dataset.state = "error";
    authMessage.textContent = error.message;
  } finally {
    updateTestAuthButton();
  }
}

function formatCandleValue(value) {
  return new Intl.NumberFormat(navigator.language, {
    maximumFractionDigits: 8,
  }).format(Number(value));
}

function formatPoints(value) {
  return new Intl.NumberFormat(navigator.language, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value));
}

function formatCandleTime(timestamp) {
  return localDateTimeFormatter.format(new Date(Number(timestamp) * 1000));
}

function appendLiquidityCell(row, value) {
  const cell = document.createElement("td");
  cell.textContent = value;
  row.append(cell);
}

function renderLiquiditySwings(swings, pivotLookback) {
  liquidityTableBody.replaceChildren();
  liquidityTableWrap.hidden = true;
  liquidityEmpty.hidden = false;

  const highs = swings?.highs ?? [];
  const lows = swings?.lows ?? [];
  const records = [...highs, ...lows].sort(
    (left, right) => Date.parse(right.pivotTime) - Date.parse(left.pivotTime),
  );
  if (records.length === 0) {
    liquidityStatus.textContent = "No swing found";
    liquidityStatus.dataset.state = "";
    liquidityEmpty.textContent =
      `No confirmed swing highs or lows in the past 24 hours (${pivotLookback}-candle pivot lookback).`;
    return;
  }

  for (const swing of records) {
    const row = document.createElement("tr");
    const values = [
      swing.side === "high" ? "Upside (high)" : "Downside (low)",
      localDateTimeFormatter.format(new Date(swing.pivotTime)),
      localDateTimeFormatter.format(new Date(swing.confirmedAt)),
      formatCandleValue(swing.level),
      `${formatCandleValue(swing.zoneTop)} / ${formatCandleValue(swing.zoneBottom)}`,
      formatCandleValue(swing.pivotVolume),
      formatCandleValue(swing.intersectionCount),
      formatCandleValue(swing.intersectionVolume),
      swing.status,
    ];
    for (const value of values) {
      appendLiquidityCell(row, value);
    }
    liquidityTableBody.append(row);
  }
  liquidityStatus.textContent = `${highs.length} highs · ${lows.length} lows`;
  liquidityStatus.dataset.state = "success";
  liquidityEmpty.hidden = true;
  liquidityTableWrap.hidden = false;
}

function appendBreakoutResultCell(row, outcome, state) {
  const cell = document.createElement("td");
  const label = document.createElement("span");
  label.className = "breakout-result";
  label.dataset.state = state;
  label.textContent = outcome;
  cell.append(label);
  row.append(cell);
}

function showBreakoutChartError(error) {
  breakoutChartWrap.hidden = true;
  breakoutChartEmpty.hidden = false;
  breakoutChartEmpty.textContent = error.message;
}

function drawSelectedBreakout(index) {
  const event = breakoutEvents[index];
  if (!event) {
    return;
  }

  const chartLibrary = window.LightweightCharts;
  if (!chartLibrary) {
    throw new Error("The breakout chart library is unavailable.");
  }

  breakoutChartWrap.hidden = false;
  breakoutChartEmpty.hidden = true;
  if (!breakoutChart) {
    breakoutChart = chartLibrary.createChart(breakoutChartContainer, {
      autoSize: true,
      layout: {
        background: { type: chartLibrary.ColorType.Solid, color: "#101722" },
        textColor: "#aab4c3",
      },
      grid: {
        vertLines: { color: "#202b39" },
        horzLines: { color: "#202b39" },
      },
      crosshair: {
        mode: chartLibrary.CrosshairMode.Normal,
      },
      rightPriceScale: { borderColor: "#293849" },
      timeScale: {
        borderColor: "#293849",
        timeVisible: true,
        secondsVisible: false,
      },
    });
    breakoutCandleSeries = breakoutChart.addSeries(
      chartLibrary.CandlestickSeries,
      {
        upColor: "#26a69a",
        downColor: "#ef5350",
        borderUpColor: "#26a69a",
        borderDownColor: "#ef5350",
        wickUpColor: "#26a69a",
        wickDownColor: "#ef5350",
      },
    );
  }

  const historicalRange = isHistoricalBacktest
    ? getLocalDateSpan(backtestDateFromInput.value, backtestDateToInput.value)
    : null;
  const from = historicalRange
    ? historicalRange.start
    : Math.max(
      Number(breakoutCandles[0]?.time ?? event.breakoutTime),
      event.breakoutTime - 30 * 60,
    );
  const to = historicalRange
    ? historicalRange.end - 1
    : event.stopHitAt ?? Number(breakoutCandles.at(-1)?.time ?? event.breakoutTime);
  const visibleCandles = breakoutCandles
    .filter((candle) => Number(candle.time) >= from && Number(candle.time) <= to)
    .map((candle) => ({
      time: Number(candle.time),
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
    }));
  if (historicalRange) {
    const candleTimes = new Set(visibleCandles.map((candle) => candle.time));
    for (const time of [historicalRange.start, historicalRange.end - 1]) {
      if (!candleTimes.has(time)) {
        visibleCandles.push({ time });
      }
    }
    visibleCandles.sort((left, right) => left.time - right.time);
  }

  breakoutCandleSeries.setData(visibleCandles);
  if (breakoutLevelLine) {
    breakoutCandleSeries.removePriceLine(breakoutLevelLine);
  }
  if (breakoutStopLine) {
    breakoutCandleSeries.removePriceLine(breakoutStopLine);
  }
  breakoutLevelLine = breakoutCandleSeries.createPriceLine({
    price: event.level,
    color: "#f0b90b",
    lineWidth: 2,
    lineStyle: chartLibrary.LineStyle.Dashed,
    axisLabelVisible: true,
    title: "Broken level",
  });
  breakoutStopLine = breakoutCandleSeries.createPriceLine({
    price: event.stopLoss,
    color: "#ef5350",
    lineWidth: 2,
    lineStyle: chartLibrary.LineStyle.Dashed,
    axisLabelVisible: true,
    title: "Stop loss",
  });
  if (historicalRange) {
    breakoutChart.timeScale().setVisibleRange({
      from: historicalRange.start,
      to: historicalRange.end - 1,
    });
  } else {
    breakoutChart.timeScale().fitContent();
  }

  const direction = event.side === "high" ? "Upside" : "Downside";
  const outcome = event.stopHitAt
    ? `SL hit at ${formatCandleTime(event.stopHitAt)}`
    : "SL not hit by the latest candle";
  breakoutChartSummary.textContent =
    `${direction} break · Level ${formatCandleValue(event.level)} · ` +
    `SL ${formatCandleValue(event.stopLoss)} · Max move ${formatPoints(event.maxFavorablePoints)} points · ${outcome}`;
}

function renderBreakoutAnalysis(
  events,
  candles,
  dailyEvents = events,
  dailyStartTime,
  dailyEndTime,
) {
  breakoutsTableBody.replaceChildren();
  breakoutEvents = [...events].sort((left, right) => right.breakoutTime - left.breakoutTime);
  breakoutCandles = [...candles].sort((left, right) => Number(left.time) - Number(right.time));
  breakoutsTableWrap.hidden = true;
  breakoutChartWrap.hidden = true;
  breakoutChartSummary.textContent = "";
  breakoutChartEmpty.hidden = false;
  dailyMoveChart.hidden = true;
  dailyMoveDetails.textContent = "";
  breakoutDailyEmpty.hidden = false;
  breakoutDailyStatus.textContent = "Loading";
  breakoutDailyStatus.dataset.state = "";

  if (breakoutEvents.length === 0) {
    breakoutStatus.textContent = "No broken levels";
    breakoutStatus.dataset.state = "";
    breakoutEmpty.hidden = false;
    breakoutEmpty.textContent = "No confirmed liquidity levels broke in this range.";
    breakoutSelect.replaceChildren(new Option("No broken levels", ""));
    breakoutSelect.disabled = true;
    breakoutChartEmpty.textContent = "The chart will appear when a broken level is available.";
    renderDailyMoveChart(dailyEvents, dailyStartTime, dailyEndTime);
    return;
  }

  const stopHits = breakoutEvents.filter((event) => event.stopHitAt !== null).length;
  breakoutStatus.textContent = `${breakoutEvents.length} breaks · ${stopHits} SL hits`;
  breakoutStatus.dataset.state = "success";
  breakoutEmpty.hidden = true;
  breakoutsTableWrap.hidden = false;
  breakoutSelect.replaceChildren();
  breakoutSelect.disabled = false;

  for (const [index, event] of breakoutEvents.entries()) {
    const direction = event.side === "high" ? "Upside" : "Downside";
    const option = new Option(
      `${direction} · ${formatCandleTime(event.breakoutTime)} · ${formatPoints(event.maxFavorablePoints)} pts · ${event.stopHitAt ? "SL hit" : "Open"}`,
      String(index),
    );
    breakoutSelect.add(option);

    const row = document.createElement("tr");
    const values = [
      direction,
      localDateTimeFormatter.format(new Date(event.pivotTime)),
      formatCandleTime(event.breakoutTime),
      formatCandleValue(event.level),
      formatCandleValue(event.breakoutExtreme),
      formatCandleValue(event.stopLoss),
      formatPoints(event.maxFavorablePoints),
    ];
    for (const value of values) {
      appendLiquidityCell(row, value);
    }
    appendBreakoutResultCell(
      row,
      event.stopHitAt ? "SL hit" : "Not hit",
      event.stopHitAt ? "stopped" : "open",
    );
    appendLiquidityCell(
      row,
      event.stopHitAt ? formatCandleTime(event.stopHitAt) : "—",
    );
    breakoutsTableBody.append(row);
  }

  breakoutChartEmpty.textContent = "";
  renderDailyMoveChart(dailyEvents, dailyStartTime, dailyEndTime);
  try {
    drawSelectedBreakout(0);
  } catch (error) {
    showBreakoutChartError(error);
  }
}

function renderDailyMoveChart(events, startTime, endTime) {
  let analysis;
  try {
    analysis = getBreakoutMoveAnalysis(events, { startTime, endTime });
  } catch (error) {
    setDailyMoveChartError(error);
    return;
  }

  dailyMoveRangeStartTime = Number.isSafeInteger(startTime) ? startTime : undefined;
  dailyMoveCountsByDate = new Map();
  dailyMoveChartTimesByDate = new Map();
  for (const event of analysis) {
    const date = getLocalDateString(new Date(event.breakoutTime * 1000));
    dailyMoveCountsByDate.set(date, (dailyMoveCountsByDate.get(date) ?? 0) + 1);
  }

  const eventCount = analysis.length;
  dailyMoveChart.setAttribute(
    "aria-label",
    isHistoricalBacktest
      ? "Individual breakout moves and stop risks for the selected date range"
      : `Individual breakout moves and stop risks from the last ${selectedBreakoutDays} days`,
  );
  breakoutDailyEmpty.hidden = eventCount > 0;
  breakoutDailyEmpty.textContent = isHistoricalBacktest
    ? "No breakouts in the selected date range."
    : `No breakouts in the last ${selectedBreakoutDays} days.`;
  dailyMoveChart.hidden = eventCount === 0;
  dailyMovePointDetails = new Map();
  dailyMovePointCount = eventCount * 2;
  if (eventCount === 0) {
    dailyMoveSessionBoundaries = [];
    dailyMoveCountsByDate = new Map();
    dailyMoveChartTimesByDate = new Map();
    dailyMoveRangeStartTime = undefined;
    dailyMoveSessionLineLayer?.replaceChildren();
    dailyMoveSeries?.setData([]);
    breakoutDailyStatus.textContent = isHistoricalBacktest
      ? "No breakouts in selected date range"
      : `No breakouts in the last ${selectedBreakoutDays} days`;
    breakoutDailyStatus.dataset.state = "";
    dailyMoveDetails.textContent = "";
    dailyChartOlderButton.disabled = true;
    dailyChartNewerButton.disabled = true;
    return;
  }

  try {
    const chartLibrary = window.LightweightCharts;
    if (!chartLibrary) {
      throw new Error("The Lightweight Charts library is unavailable.");
    }

    dailyMoveChartInstance ??= createDailyMoveChart(chartLibrary);
    const data = [];
    dailyMoveSessionBoundaries = getLocalSessionBoundaries(startTime, endTime);
    for (const time of [startTime, ...dailyMoveSessionBoundaries]) {
      if (!Number.isSafeInteger(time)) {
        continue;
      }
      const date = getLocalDateString(new Date(time * 1000));
      if (!dailyMoveCountsByDate.has(date)) {
        dailyMoveCountsByDate.set(date, 0);
      }
      if (!dailyMoveChartTimesByDate.has(date)) {
        dailyMoveChartTimesByDate.set(date, []);
      }
    }
    const offsetsByBreakoutTime = new Map();
    for (const event of analysis) {
      const baseTime = event.breakoutTime;
      const offset = offsetsByBreakoutTime.get(baseTime) ?? 0;
      offsetsByBreakoutTime.set(baseTime, offset + 2);
      const favorableTime = baseTime + offset;
      const riskTime = favorableTime + 1;
      const eventDate = getLocalDateString(new Date(baseTime * 1000));
      const chartTimes = dailyMoveChartTimesByDate.get(eventDate) ?? [];
      chartTimes.push(favorableTime);
      dailyMoveChartTimesByDate.set(eventDate, chartTimes);
      const isUpside = event.side === "high";
      const direction = isUpside ? "Upside" : "Downside";
      const outcome = event.stopHitAt
        ? `SL hit at ${formatCandleTime(event.stopHitAt)}`
        : "SL not hit";
      const details = {
        event,
        direction,
        outcome,
      };
      data.push(
        {
          time: favorableTime,
          value: event.favorablePercent,
          color: isUpside ? "#31b77b" : "#ed8a61",
        },
        {
          time: riskTime,
          value: -event.stopRiskPercent,
          color: "#e25252",
        },
      );
      dailyMovePointDetails.set(favorableTime, { ...details, metric: "Favorable move", value: event.favorablePercent });
      dailyMovePointDetails.set(riskTime, { ...details, metric: "Stop risk", value: event.stopRiskPercent });
    }
    for (const times of dailyMoveChartTimesByDate.values()) {
      times.sort((left, right) => left - right);
    }

    const dataTimes = new Set(data.map((point) => point.time));
    const rangeAnchors = Number.isSafeInteger(startTime)
      ? [
        startTime,
        ...(isHistoricalBacktest && Number.isSafeInteger(endTime) ? [endTime - 1] : []),
      ]
      : [];
    for (const time of [...dailyMoveSessionBoundaries, ...rangeAnchors]) {
      if (!dataTimes.has(time)) {
        data.push({ time, value: 0, color: "#101722" });
        dataTimes.add(time);
      }
    }
    data.sort((left, right) => left.time - right.time);
    dailyMovePointCount = data.length;
    dailyMoveSeries.setData(data);
    dailyMoveChartInstance.timeScale().applyOptions({
      rightOffset: 3,
      barSpacing: 12,
    });
    if (isHistoricalBacktest && rangeAnchors.length === 2) {
      dailyMoveChartInstance.timeScale().setVisibleRange({
        from: startTime,
        to: endTime - 1,
      });
    } else if (dailyMovePointCount > 50) {
      dailyMoveChartInstance.timeScale().setVisibleLogicalRange({
        from: dailyMovePointCount - 50,
        to: dailyMovePointCount - 1,
      });
    } else {
      dailyMoveChartInstance.timeScale().fitContent();
    }
    dailyMoveDetails.textContent = "Hover over a bar to see its breakout time, percentage, level, and SL result.";
    breakoutDailyStatus.textContent = isHistoricalBacktest
      ? `${eventCount} in selected range`
      : `${eventCount} in last ${selectedBreakoutDays} days`;
    breakoutDailyStatus.dataset.state = "success";
    breakoutDailyEmpty.hidden = true;
    requestAnimationFrame(updateDailyChartView);
  } catch (error) {
    setDailyMoveChartError(error);
  }
}

function createDailyMoveChart(chartLibrary) {
  const chart = chartLibrary.createChart(dailyMoveChart, {
    autoSize: true,
    layout: {
      background: { type: chartLibrary.ColorType.Solid, color: "#101722" },
      textColor: "#aab4c3",
    },
    grid: {
      vertLines: { color: "#202b39" },
      horzLines: { color: "#202b39" },
    },
    crosshair: {
      mode: chartLibrary.CrosshairMode.Normal,
    },
    rightPriceScale: {
      visible: true,
      borderColor: "#293849",
      autoScale: true,
    },
    handleScale: {
      mouseWheel: true,
      pinch: true,
      axisPressedMouseMove: { time: true, price: true },
      axisDoubleClickReset: { time: true, price: true },
    },
    handleScroll: {
      mouseWheel: true,
      pressedMouseMove: true,
      horzTouchDrag: true,
      vertTouchDrag: false,
    },
    timeScale: {
      borderColor: "#293849",
      timeVisible: true,
      secondsVisible: false,
      tickMarkFormatter: (time) => new Intl.DateTimeFormat(navigator.language, {
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(Number(time) * 1000)),
    },
    localization: {
      timeFormatter: (time) => formatCandleTime(time),
    },
  });
  const series = chart.addSeries(chartLibrary.HistogramSeries, {
    base: 0,
    priceFormat: {
      type: "custom",
      formatter: (price) => `${Number(price).toFixed(2)}%`,
      minMove: 0.01,
    },
    lastValueVisible: false,
    priceLineVisible: false,
  });
  series.createPriceLine({
    price: 0.1,
    color: "#f0b90b",
    lineWidth: 1,
    lineStyle: chartLibrary.LineStyle.Dashed,
    axisLabelVisible: true,
    title: "0.10%",
  });
  series.createPriceLine({
    price: 0.5,
    color: "#f0b90b",
    lineWidth: 1,
    lineStyle: chartLibrary.LineStyle.Dashed,
    axisLabelVisible: true,
    title: "0.50%",
  });
  series.createPriceLine({
    price: 1,
    color: "#f0b90b",
    lineWidth: 1,
    lineStyle: chartLibrary.LineStyle.Dashed,
    axisLabelVisible: true,
    title: "1.00%",
  });
  dailyMoveSessionLineLayer = document.createElement("div");
  dailyMoveSessionLineLayer.className = "daily-session-line-layer";
  dailyMoveSessionLineLayer.setAttribute("aria-hidden", "true");
  dailyMoveChart.append(dailyMoveSessionLineLayer);
  chart.subscribeCrosshairMove((parameter) => {
    const point = parameter.seriesData.get(series);
    const details = point ? dailyMovePointDetails.get(Number(point.time)) : undefined;
    dailyMoveDetails.textContent = details
      ? `${details.direction} · ${formatCandleTime(details.event.breakoutTime)} · ` +
        `${details.metric}: ${formatPoints(details.value)}% · ` +
        `Level ${formatCandleValue(details.event.level)} · ${details.outcome}`
      : "Hover over a bar to see its breakout time, percentage, level, and SL result.";
  });
  chart.timeScale().subscribeVisibleLogicalRangeChange(updateDailyChartView);
  new ResizeObserver(updateDailySessionLines).observe(dailyMoveChart);
  dailyMoveSeries = series;
  return chart;
}

function setDailyMoveChartError(error) {
  breakoutDailyStatus.textContent = "Chart unavailable";
  breakoutDailyStatus.dataset.state = "error";
  breakoutDailyEmpty.hidden = false;
  breakoutDailyEmpty.textContent = error.message;
  dailyMoveChart.hidden = true;
  dailyMoveDetails.textContent = "";
  dailyChartOlderButton.disabled = true;
  dailyChartNewerButton.disabled = true;
}

function updateDailyChartNavigation() {
  if (!dailyMoveChartInstance || dailyMovePointCount === 0) {
    dailyChartOlderButton.disabled = true;
    dailyChartNewerButton.disabled = true;
    return;
  }
  const range = dailyMoveChartInstance.timeScale().getVisibleLogicalRange();
  if (!range) {
    dailyChartOlderButton.disabled = true;
    dailyChartNewerButton.disabled = true;
    return;
  }
  const rangeWidth = range.to - range.from;
  const maxFrom = Math.max(0, dailyMovePointCount - 1 - rangeWidth);
  dailyChartOlderButton.disabled = range.from <= 0.5;
  dailyChartNewerButton.disabled = range.from >= maxFrom - 0.5;
}

function updateDailyChartView() {
  updateDailyChartNavigation();
  updateDailySessionLines();
}

function updateDailySessionLines() {
  if (!dailyMoveChartInstance || !dailyMoveSessionLineLayer) {
    return;
  }

  const timeScale = dailyMoveChartInstance.timeScale();
  const lines = [];
  const visibleLabelPositions = new Map();
  const getVisibleX = (time) => {
    const x = timeScale.timeToCoordinate(time);
    return x !== null && Number.isFinite(x) && x >= 0 && x <= dailyMoveChart.clientWidth
      ? x
      : undefined;
  };
  const formatDayLabel = (time) => {
    const date = new Date(time * 1000);
    const count = dailyMoveCountsByDate.get(getLocalDateString(date)) ?? 0;
    return `${localSessionDateFormatter.format(date)}\n${count} breakout${count === 1 ? "" : "s"}`;
  };
  for (const [date, times] of dailyMoveChartTimesByDate) {
    for (const time of times) {
      const x = getVisibleX(time);
      if (x !== undefined) {
        visibleLabelPositions.set(date, { time, x });
        break;
      }
    }
  }
  for (const boundary of dailyMoveSessionBoundaries) {
    const x = getVisibleX(boundary);
    if (x === undefined) {
      continue;
    }
    const line = document.createElement("span");
    line.className = "daily-session-line";
    line.style.left = `${x + 1}px`;
    const date = getLocalDateString(new Date(boundary * 1000));
    if (!visibleLabelPositions.has(date)) {
      visibleLabelPositions.set(date, { time: boundary, x });
    }
    lines.push(line);
  }
  if (Number.isSafeInteger(dailyMoveRangeStartTime)) {
    const date = getLocalDateString(new Date(dailyMoveRangeStartTime * 1000));
    const x = getVisibleX(dailyMoveRangeStartTime);
    if (x !== undefined && !visibleLabelPositions.has(date)) {
      visibleLabelPositions.set(date, { time: dailyMoveRangeStartTime, x });
    }
  }
  for (const { time, x } of visibleLabelPositions.values()) {
    const label = document.createElement("span");
    label.className = "daily-session-line-label";
    label.style.left = `${x + 4}px`;
    label.textContent = formatDayLabel(time);
    lines.push(label);
  }
  dailyMoveSessionLineLayer.replaceChildren(...lines);
}

function scrollDailyChart(direction) {
  const timeScale = dailyMoveChartInstance?.timeScale();
  const range = timeScale?.getVisibleLogicalRange();
  if (!range) {
    return;
  }
  const rangeWidth = range.to - range.from;
  const maxFrom = Math.max(0, dailyMovePointCount - 1 - rangeWidth);
  const step = Math.max(12, rangeWidth * 0.75);
  const from = Math.min(maxFrom, Math.max(0, range.from + direction * step));
  timeScale.setVisibleLogicalRange({ from, to: from + rangeWidth });
}

function appendCandleRow(candle) {
  const row = document.createElement("tr");
  const values = [
    formatCandleTime(candle.time),
    formatCandleValue(candle.open),
    formatCandleValue(candle.high),
    formatCandleValue(candle.low),
    formatCandleValue(candle.close),
    formatCandleValue(candle.volume),
  ];

  for (const value of values) {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.append(cell);
  }
  candlesTableBody.append(row);
}

async function loadCandles(
  breakoutDays = selectedBreakoutDays,
  resolution = selectedResolution,
  pivotLookback = selectedPivotLookback,
) {
  isHistoricalBacktest = false;
  selectedBreakoutDays = breakoutDays;
  setSelectedResolution(resolution);
  setSelectedPivotLookback(pivotLookback);
  setCandleIntervalButtonsDisabled(true);
  pivotLookbackSelect.disabled = true;
  for (const button of quickRangeButtons) {
    button.disabled = true;
    button.setAttribute(
      "aria-pressed",
      String(Number(button.dataset.breakoutDays) === selectedBreakoutDays),
    );
  }
  loadCandlesButton.disabled = true;
  loadBacktestDateButton.disabled = true;
  breakoutRangeLabel.textContent =
    `LAST ${selectedBreakoutDays} DAYS · ${selectedResolution} · ` +
    `PIVOT ${selectedPivotLookback} · LOCAL TIME`;
  candlesStatus.textContent = "Loading";
  candlesStatus.dataset.state = "";
  candlesEmpty.hidden = false;
  candlesEmpty.textContent = "Requesting candle data…";
  candlesTableWrap.hidden = true;
  candlesTableBody.replaceChildren();
  liquidityStatus.textContent = "Loading";
  liquidityStatus.dataset.state = "";
  liquidityEmpty.hidden = false;
  liquidityEmpty.textContent = "Calculating liquidity swings…";
  liquidityTableWrap.hidden = true;
  liquidityTableBody.replaceChildren();
  breakoutStatus.textContent = "Loading";
  breakoutStatus.dataset.state = "";
  breakoutEmpty.hidden = false;
  breakoutEmpty.textContent = "Analyzing broken levels…";
  breakoutsTableWrap.hidden = true;
  breakoutsTableBody.replaceChildren();
  breakoutSelect.disabled = true;
  breakoutChartWrap.hidden = true;
  breakoutChartSummary.textContent = "";
  breakoutChartEmpty.hidden = false;
  breakoutChartEmpty.textContent = "Analyzing broken levels…";
  dailyMoveChart.hidden = true;
  dailyMoveDetails.textContent = "";
  breakoutDailyStatus.textContent = "Loading";
  breakoutDailyStatus.dataset.state = "";
  breakoutDailyEmpty.hidden = false;
  breakoutDailyEmpty.textContent =
    `Loading breakouts from the last ${selectedBreakoutDays} days…`;
  dailyChartOlderButton.disabled = true;
  dailyChartNewerButton.disabled = true;

  try {
    const query = new URLSearchParams({
      days: String(selectedBreakoutDays),
      resolution: selectedResolution,
      pivotLookback: String(selectedPivotLookback),
    });
    const response = await fetch(`/api/deltaexchange/market-data/candles?${query}`);
    const result = await readResponse(response);
    const candles = [...result.candles].sort((a, b) => Number(b.time) - Number(a.time));
    for (const candle of candles) {
      appendCandleRow(candle);
    }

    candlesStatus.textContent = `${candles.length.toLocaleString()} candles`;
    candlesStatus.dataset.state = "success";
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    candlesRange.textContent =
      `BTCUSD.P · ${formatResolution(result.resolution)} · Last 24 hours · ` +
      `Local timezone ${timeZone} · API symbol ${result.apiSymbol}`;
    candlesEmpty.hidden = candles.length > 0;
    candlesEmpty.textContent = "No candles were returned for this range.";
    candlesTableWrap.hidden = candles.length === 0;
    renderLiquiditySwings(result.liquiditySwings, result.pivotLookback);
    renderBreakoutAnalysis(
      result.liquidityBreakouts,
      result.candles,
      result.dailyLiquidityBreakouts,
      result.breakoutStart,
      result.end,
    );
    breakoutRangeLabel.textContent =
      `LAST ${selectedBreakoutDays} DAYS · ${selectedResolution} · ` +
      `PIVOT ${selectedPivotLookback} · LOCAL TIME`;
    return true;
  } catch (error) {
    candlesStatus.textContent = "Request failed";
    candlesStatus.dataset.state = "error";
    candlesEmpty.textContent = error.message;
    candlesTableWrap.hidden = true;
    liquidityStatus.textContent = "Unavailable";
    liquidityStatus.dataset.state = "error";
    liquidityEmpty.textContent = error.message;
    liquidityTableWrap.hidden = true;
    breakoutStatus.textContent = "Unavailable";
    breakoutStatus.dataset.state = "error";
    breakoutEmpty.textContent = error.message;
    breakoutsTableWrap.hidden = true;
    breakoutChartEmpty.textContent = error.message;
    breakoutDailyStatus.textContent = "Unavailable";
    breakoutDailyStatus.dataset.state = "error";
    breakoutDailyEmpty.textContent = error.message;
    dailyMoveChart.hidden = true;
    dailyMoveDetails.textContent = "";
    dailyChartOlderButton.disabled = true;
    dailyChartNewerButton.disabled = true;
    return false;
  } finally {
    loadCandlesButton.disabled = false;
    loadBacktestDateButton.disabled = false;
    setCandleIntervalButtonsDisabled(false);
    pivotLookbackSelect.disabled = false;
    quickRangeButtons.forEach((button) => {
      button.disabled = false;
    });
  }
}

async function loadBacktestDate() {
  let range;
  try {
    range = getLocalDateSpan(
      backtestDateFromInput.value,
      backtestDateToInput.value,
    );
  } catch (error) {
    breakoutDailyStatus.textContent = "Invalid date";
    breakoutDailyStatus.dataset.state = "error";
    breakoutDailyEmpty.hidden = false;
    breakoutDailyEmpty.textContent = error.message;
    return;
  }

  loadBacktestDateButton.disabled = true;
  loadCandlesButton.disabled = true;
  backtestDateFromInput.disabled = true;
  backtestDateToInput.disabled = true;
  pivotLookbackSelect.disabled = true;
  setCandleIntervalButtonsDisabled(true);
  quickRangeButtons.forEach((button) => {
    button.disabled = true;
    button.setAttribute("aria-pressed", "false");
  });
  isHistoricalBacktest = true;
  const localDateFormatter = new Intl.DateTimeFormat(navigator.language, {
    year: "numeric",
    month: "short",
    day: "2-digit",
  });
  breakoutRangeLabel.textContent =
    `${localDateFormatter.format(new Date(range.start * 1000))} – ` +
    `${localDateFormatter.format(new Date((range.end - 1) * 1000))} · ` +
    `${selectedResolution} · PIVOT ${selectedPivotLookback} · LOCAL TIME`;
  breakoutStatus.textContent = "Loading";
  breakoutStatus.dataset.state = "";
  breakoutEmpty.hidden = false;
  breakoutEmpty.textContent = "Loading breakouts for the selected date range…";
  breakoutsTableWrap.hidden = true;
  breakoutChartWrap.hidden = true;
  breakoutChartEmpty.hidden = false;
  breakoutChartEmpty.textContent = "Loading selected-range breakouts…";
  breakoutDailyStatus.textContent = "Loading";
  breakoutDailyStatus.dataset.state = "";
  breakoutDailyEmpty.hidden = false;
  breakoutDailyEmpty.textContent = "Loading breakouts for the selected date range…";
  dailyMoveChart.hidden = true;
  dailyMoveDetails.textContent = "";
  dailyChartOlderButton.disabled = true;
  dailyChartNewerButton.disabled = true;

  try {
    const query = new URLSearchParams({
      start: String(range.start),
      end: String(range.end),
      resolution: selectedResolution,
      pivotLookback: String(selectedPivotLookback),
    });
    const response = await fetch(`/api/deltaexchange/market-data/candles?${query}`);
    const result = await readResponse(response);
    renderBreakoutAnalysis(
      result.liquidityBreakouts,
      result.candles,
      result.dailyLiquidityBreakouts,
      range.start,
      range.end,
    );
  } catch (error) {
    breakoutStatus.textContent = "Unavailable";
    breakoutStatus.dataset.state = "error";
    breakoutEmpty.hidden = false;
    breakoutEmpty.textContent = error.message;
    breakoutsTableWrap.hidden = true;
    breakoutChartEmpty.hidden = false;
    breakoutChartEmpty.textContent = error.message;
    breakoutDailyStatus.textContent = "Unavailable";
    breakoutDailyStatus.dataset.state = "error";
    breakoutDailyEmpty.hidden = false;
    breakoutDailyEmpty.textContent = error.message;
    dailyMoveChart.hidden = true;
    dailyMoveDetails.textContent = "";
  } finally {
    loadBacktestDateButton.disabled = false;
    loadCandlesButton.disabled = false;
    backtestDateFromInput.disabled = false;
    backtestDateToInput.disabled = false;
    setCandleIntervalButtonsDisabled(false);
    pivotLookbackSelect.disabled = false;
    quickRangeButtons.forEach((button) => {
      button.disabled = false;
    });
  }
}

const today = getLocalDateString();
backtestDateFromInput.value = today;
backtestDateToInput.value = today;
backtestDateFromInput.max = today;
backtestDateToInput.max = today;
synchronizeBacktestDateInputs(backtestDateToInput);
backtestDateFromInput.addEventListener("change", () => {
  synchronizeBacktestDateInputs(backtestDateFromInput);
});
backtestDateToInput.addEventListener("change", () => {
  synchronizeBacktestDateInputs(backtestDateToInput);
});
deltaApiKeyInput.addEventListener("input", updateTestAuthButton);
deltaApiSecretInput.addEventListener("input", updateTestAuthButton);
testAuthButton.addEventListener("click", async () => {
  const apiKey = deltaApiKeyInput.value.trim();
  const apiSecret = deltaApiSecretInput.value.trim();
  const hasBrowserCredentials = apiKey.length > 0 && apiSecret.length > 0;
  const hasPartialBrowserCredentials = (apiKey.length > 0) !== (apiSecret.length > 0);

  if (hasPartialBrowserCredentials) {
    authenticationStatus.textContent = "Enter both credentials or clear both fields.";
    authenticationStatus.dataset.state = "error";
    return;
  }

  const credentials = hasBrowserCredentials
    ? {
        DELTA_EXCHANGE_API_KEY: apiKey,
        DELTA_EXCHANGE_API_SECRET: apiSecret,
      }
    : undefined;
  deltaApiKeyInput.value = "";
  deltaApiSecretInput.value = "";
  isTestingAuthentication = true;
  updateTestAuthButton();
  authenticationStatus.textContent = "Testing";
  authenticationStatus.dataset.state = "";

  try {
    const response = await fetch("/api/deltaexchange/auth/test", {
      method: "POST",
      ...(credentials && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentials),
      }),
    });
    const result = await readResponse(response);
    authenticationStatus.textContent = result.authenticated
      ? "Authenticated"
      : "Authentication failed";
    authenticationStatus.dataset.state = result.authenticated ? "success" : "error";
  } catch (error) {
    authenticationStatus.textContent = error.message;
    authenticationStatus.dataset.state = "error";
  } finally {
    isTestingAuthentication = false;
    updateTestAuthButton();
  }
});

loadCandlesButton.addEventListener(
  "click",
  () => loadCandles(selectedBreakoutDays, selectedResolution),
);
loadBacktestDateButton.addEventListener("click", loadBacktestDate);
pivotLookbackSelect.addEventListener("change", async () => {
  const keepHistoricalRange = isHistoricalBacktest;
  const pivotLookback = Number(pivotLookbackSelect.value);
  const loaded = await loadCandles(
    selectedBreakoutDays,
    selectedResolution,
    pivotLookback,
  );
  if (loaded && keepHistoricalRange) {
    await loadBacktestDate();
  }
});
for (const button of quickRangeButtons) {
  button.addEventListener("click", () => {
    loadCandles(Number(button.dataset.breakoutDays), selectedResolution);
  });
}
for (const button of candleIntervalButtons) {
  button.addEventListener("click", async () => {
    if (button.dataset.resolution === selectedResolution) {
      return;
    }
    const keepHistoricalDate = isHistoricalBacktest;
    const loaded = await loadCandles(selectedBreakoutDays, button.dataset.resolution);
    if (loaded && keepHistoricalDate) {
      await loadBacktestDate();
    }
  });
}
breakoutSelect.addEventListener("change", () => {
  try {
    drawSelectedBreakout(Number(breakoutSelect.value));
  } catch (error) {
    showBreakoutChartError(error);
  }
});
dailyChartOlderButton.addEventListener("click", () => {
  scrollDailyChart(-1);
});
dailyChartNewerButton.addEventListener("click", () => {
  scrollDailyChart(1);
});
loadConfigurationStatus();
loadCandles();
