import {
  ADMIN_TABLES,
  CROSSED_STOP_REBASE_BUFFER_PERCENT,
  DEFAULT_PAPER_STRATEGY,
  DELTA_PRODUCT_ID,
  LEGACY_PAPER_STRATEGIES,
  MIN_INITIAL_STOP_LOSS_PERCENT,
  PAPER_ALARM_MS,
  PAPER_CONFIG,
  PAPER_STRATEGIES,
  POSITION_SNAPSHOT_INTERVAL_MS,
  RUNTIME_SNAPSHOT_INTERVAL_MS,
  applyCandleProfitLock,
  calculateExchangeStopUpdatePrice,
  calculateInitialExchangeStopPrice,
  configuredEndpoint,
  configuredOrderSize,
  createInitialProtectiveStopPayload,
  createSwingEntryOrderPayload,
  createProtectiveStopUpdatePayload,
  exchangeOrderResponse,
  findPaperStrategy,
  firstNumber,
  jsonResponse,
  latestUnbrokenSwing,
  numberOrNull,
  paperStrategyKey,
  paperTradeRemark,
  shouldAttemptNewExchangeStopTarget,
  toIsoTimestamp,
  validateDeltaOrder
} from "../lib/core.js";
import { findLiquiditySwings } from "../../liquidity-swings-indicator.js";
import { fetchDeltaCandles } from "../services/market-data.js";
import { findSmcRetestSignal } from "../lib/smc-strategy.js";
import { validateLiquiditySwingOrderBlockGap } from "../lib/liquidity-swing-order-block-filter.js";
import {
  findInternalOrderBlocks,
  findSwingOrderBlocks
} from "../lib/smart-money-concepts.js";

const MAX_API_ERRORS = 500;

export class BtcLtpDurableObject {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.clients = new Set();
    this.socket = null;
    this.keepAliveTimer = null;
    this.reconnectTimer = null;
    this.startPromise = null;
    this.alarmScheduled = false;
    this.apiErrors = [];
    this.initializeDatabase();
    this.latest = null;
    this.lastLtpUpdatedAt = 0;
    this.marketCandleCache = new Map(PAPER_STRATEGIES.map(strategy => [
      paperStrategyKey(strategy),
      {
        candleStart: null,
        candle: { open: null, high: null, low: null, close: null },
        completedCandle: null
      }
    ]));
    this.lastStopCandleRefreshAt = new Map();
    this.exchangeProtectiveStopCache = new Map(
      this.sql.exec(
        "SELECT * FROM exchange_protective_stops WHERE status = 'active'"
      ).toArray().map(position => [String(position.entry_order_id), position])
    );
    this.lastExchangeStopSnapshotAt = new Map(
      [...this.exchangeProtectiveStopCache.keys()].map(orderId => [orderId, Date.now()])
    );
    this.exchangeStopUpdatesInFlight = new Set();
  }

  async fetch(request) {
    const url = new URL(request.url);
    let response;
    try {
      response = await this.handleRequest(request);
    } catch (error) {
      this.recordApiError({
        endpoint: url.pathname,
        method: request.method,
        status: 500,
        message: error instanceof Error ? error.message : "Durable Object API request failed"
      });
      throw error;
    }
    if (response.status >= 400) {
      let message = `Request returned HTTP ${response.status}`;
      try {
        const body = await response.clone().json();
        if (typeof body?.error === "string") message = body.error;
      } catch {
        message = `Request returned HTTP ${response.status} with a non-JSON error`;
      }
      this.recordApiError({
        endpoint: url.pathname,
        method: request.method,
        status: response.status,
        message
      });
    }
    return response;
  }

  async handleRequest(request) {
    const url = new URL(request.url);

    if (url.pathname === "/monitoring/errors") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "GET" });
      }
      return jsonResponse({ errors: this.apiErrors });
    }

    if (url.pathname === "/monitoring/errors/clear") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "POST" });
      }
      const cleared = this.apiErrors.length;
      this.apiErrors = [];
      return jsonResponse({ cleared });
    }

    if (url.pathname === "/monitoring/errors/record") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "POST" });
      }
      let error;
      try {
        error = await request.json();
      } catch {
        return jsonResponse({ error: "Expected a JSON body" }, 400);
      }
      if (
        !error ||
        typeof error.endpoint !== "string" ||
        typeof error.method !== "string" ||
        typeof error.message !== "string"
      ) {
        return jsonResponse({ error: "Invalid API error record" }, 400);
      }
      this.recordApiError(error);
      return jsonResponse({ recorded: true }, 202);
    }

    if (url.pathname === "/start") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "POST" });
      }
      await this.ensureConnected();
      const swingScan = await this.scanAutomaticSwingEntries();
      const smcScan = await this.scanSmcSignals();
      return jsonResponse({ started: true, swingScan, smcScan }, 202);
    }

    if (url.pathname === "/delta-order-update-webhook") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405, { allow: "POST" });
      }
      let event;
      try {
        event = await request.json();
      } catch {
        return jsonResponse({ error: "Expected a JSON body" }, 400);
      }
      if (!event || typeof event !== "object" || Array.isArray(event) || event.type !== "orders") {
        return jsonResponse({ error: "Expected a Delta orders WebSocket event" }, 400);
      }
      return this.handleDeltaOrderWebhook(event);
    }

    if (url.pathname === "/exchange-order-placement") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Expected a JSON body" }, 400);
      }
      const validation = validateDeltaOrder(body, this.env);
      if (!validation.order) {
        return jsonResponse({ error: validation.error }, 400);
      }
      return this.submitDeltaOrder(validation.order);
    }

    if (url.pathname === "/admin/tables") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      const tables = Object.entries(ADMIN_TABLES).map(([name, config]) => ({
        name,
        label: config.label,
        primaryKey: config.primaryKey,
        count: this.sql.exec(`SELECT COUNT(*) AS count FROM ${name}`).toArray()[0].count
      }));
      return jsonResponse({ tables });
    }

    if (url.pathname === "/admin/table") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      const tableName = url.searchParams.get("name");
      const config = Object.hasOwn(ADMIN_TABLES, tableName)
        ? ADMIN_TABLES[tableName]
        : null;
      if (!config) return jsonResponse({ error: "Unknown table" }, 400);

      const requestedLimit = Number(url.searchParams.get("limit") ?? "50");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      if (
        !Number.isSafeInteger(requestedLimit) || requestedLimit < 1 ||
        !Number.isSafeInteger(offset) || offset < 0
      ) {
        return jsonResponse({ error: "Invalid pagination values" }, 400);
      }
      const limit = Math.min(requestedLimit, 100);
      const count = this.sql.exec(
        `SELECT COUNT(*) AS count FROM ${tableName}`
      ).toArray()[0].count;
      const columns = this.sql.exec(`PRAGMA table_info(${tableName})`)
        .toArray()
        .map(column => column.name);
      const rows = this.sql.exec(
        `SELECT * FROM ${tableName}
         ORDER BY ${config.orderBy ?? config.primaryKey} DESC, ${config.primaryKey} DESC
         LIMIT ? OFFSET ?`,
        limit,
        offset
      ).toArray();
      return jsonResponse({
        table: tableName,
        primaryKey: config.primaryKey,
        deletable: config.deletable !== false,
        columns,
        rows,
        count,
        limit,
        offset
      });
    }

    if (url.pathname === "/admin/row") {
      if (request.method !== "DELETE") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Expected a JSON body" }, 400);
      }
      const tableName = body?.table;
      const config = Object.hasOwn(ADMIN_TABLES, tableName)
        ? ADMIN_TABLES[tableName]
        : null;
      if (!config) return jsonResponse({ error: "Unknown table" }, 400);
      if (config.deletable === false) {
        return jsonResponse({
          error: "Order-attempt rows are retained as the duplicate-prevention ledger"
        }, 409);
      }
      const rowKey = config.keyType === "number" ? Number(body.id) : body.id;
      if (
        (config.keyType === "number" && !Number.isSafeInteger(rowKey)) ||
        (config.keyType === "string" && (typeof rowKey !== "string" || !rowKey))
      ) {
        return jsonResponse({ error: "Invalid row key" }, 400);
      }

      let deleted = 0;
      this.state.storage.transactionSync(() => {
        deleted = this.sql.exec(
          `DELETE FROM ${tableName} WHERE ${config.primaryKey} = ?`,
          rowKey
        ).rowsWritten;
      });
      if (!deleted) return jsonResponse({ error: "Row not found" }, 404);
      return jsonResponse({
        deleted: true,
        table: tableName,
        id: rowKey,
        reset: false
      });
    }

    if (url.pathname === "/ltp") {
      this.ensureConnected().catch(error => console.error("BTCUSD feed startup failed", error));
      const feed = this.socket?.readyState === WebSocket.OPEN ? "live" : "connecting";
      return jsonResponse({
        ...(this.latest ?? { symbol: "BTCUSD" }),
        status: feed
      });
    }

    if (url.pathname === "/events") {
      return this.createSseResponse(request);
    }

    return new Response("Not found", { status: 404 });
  }

  recordApiError({ endpoint, method, status = null, message }) {
    this.apiErrors.unshift({
      id: crypto.randomUUID(),
      occurredAt: new Date().toISOString(),
      endpoint: String(endpoint).slice(0, 200),
      method: String(method).slice(0, 12),
      status: Number.isSafeInteger(status) ? status : null,
      message: String(message).slice(0, 500)
    });
    if (this.apiErrors.length > MAX_API_ERRORS) {
      this.apiErrors.length = MAX_API_ERRORS;
    }
  }

  async handleDeltaOrderWebhook(event) {
    const now = Date.now();
    const eventOrderId = Number(event.id);
    const filledSize = Number(event.filled_size);
    if (
      event.state === "closed" &&
      Number.isSafeInteger(eventOrderId) &&
      Number.isSafeInteger(filledSize) &&
      filledSize > 0
    ) {
      const stop = this.sql.exec(
        "SELECT entry_order_id FROM exchange_protective_stops WHERE stop_order_id = ?",
        eventOrderId
      ).toArray()[0];
      if (stop) {
        this.sql.exec(
          "UPDATE exchange_protective_stops SET status = 'closed', updated_at = ? WHERE entry_order_id = ?",
          now,
          stop.entry_order_id
        );
        this.exchangeProtectiveStopCache.delete(String(stop.entry_order_id));
        return jsonResponse({ accepted: true, stopClosed: true }, 202);
      }
      if (event.reduce_only === true) {
        return jsonResponse({ accepted: true, ignored: "unmatched_reduce_only_fill" }, 202);
      }
    }

    const configuredSize = configuredOrderSize(this.env);
    if (
      event.state !== "closed" ||
      event.reduce_only !== false ||
      !Number.isSafeInteger(eventOrderId) ||
      !Number.isSafeInteger(filledSize) ||
      filledSize < 1 ||
      event.product_id !== DELTA_PRODUCT_ID ||
      (event.product_symbol !== undefined && event.product_symbol !== "BTCUSD") ||
      typeof event.client_order_id !== "string"
    ) {
      return jsonResponse({ accepted: true, ignored: "not_a_filled_entry" }, 202);
    }
    if (configuredSize === null) {
      return jsonResponse({ error: "DELTA_ORDER_SIZE is not configured correctly" }, 503);
    }
    if (filledSize > configuredSize) {
      return jsonResponse({
        accepted: true,
        ignored: "filled_size_exceeds_configured_order_size"
      }, 202);
    }
    const strategyMatch = /^(1m14|15m14)_\d+$/.exec(event.client_order_id);
    if (!strategyMatch) {
      return jsonResponse({ accepted: true, ignored: "unrecognized_client_order_id" }, 202);
    }
    this.sql.exec(
      `UPDATE exchange_order_attempts
       SET status = 'filled', exchange_order_id = ?, updated_at = ?
       WHERE client_order_id = ?`,
      eventOrderId,
      now,
      `client-order:${event.client_order_id}`
    );
    const strategy = strategyMatch[1] === "1m14"
      ? PAPER_STRATEGIES[1]
      : PAPER_STRATEGIES[0];
    if (event.side !== "buy" && event.side !== "sell") {
      return jsonResponse({ error: "Filled order is missing a valid side" }, 400);
    }
    const entryPrice = Number(event.average_fill_price);
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
      return jsonResponse({ error: "Filled order is missing a valid average_fill_price" }, 400);
    }
    const existing = this.sql.exec(
      "SELECT status FROM exchange_protective_stops WHERE entry_order_id = ?",
      eventOrderId
    ).toArray()[0];
    if (existing) {
      return jsonResponse({
        accepted: true,
        duplicate: true,
        stopStatus: existing.status
      }, 202);
    }

    const candle = await this.exchangeEntryCandle(event, strategy);
    const usedEntryPriceFallback = candle === null;
    if (usedEntryPriceFallback) {
      console.warn(
        "Could not load entry candle; using 0.05% fallback protective stop",
        eventOrderId
      );
    }

    const isLong = event.side === "buy";
    const stopPrice = calculateInitialExchangeStopPrice(
      entryPrice,
      candle,
      isLong,
      strategy.maxInitialStopLossPercent
    );
    if (
      !Number.isFinite(stopPrice) ||
      (isLong ? stopPrice >= entryPrice : stopPrice <= entryPrice)
    ) {
      return jsonResponse({ error: "Entry candle did not produce a protective stop price" }, 422);
    }
    const apiKey = this.env?.DELTA_API_KEY?.trim();
    if (!apiKey) {
      return jsonResponse({ error: "Delta API key is not configured on this Worker" }, 503);
    }
    const stopSide = isLong ? "sell" : "buy";
    const stopOrderClientId = `sl_${eventOrderId}`;
    let stopOrder;
    try {
      stopOrder = createInitialProtectiveStopPayload({
        size: filledSize,
        side: stopSide,
        stopPrice,
        clientOrderId: stopOrderClientId
      });
    } catch (error) {
      console.error("Could not build production protective-stop order", eventOrderId, error);
      return jsonResponse({ error: "Could not build a valid protective-stop order" }, 422);
    }

    let stopOrderId;
    let reservation;
    try {
      reservation = this.reserveDeltaOrderAttempt(stopOrder);
    } catch (error) {
      console.error("Could not reserve the protective-stop attempt", eventOrderId, error);
      return jsonResponse({ error: "Could not record the protective-stop attempt" }, 503);
    }

    if (reservation.duplicate) {
      stopOrderId = reservation.attempt.exchange_order_id;
      if (reservation.attempt.request_payload !== JSON.stringify(stopOrder)) {
        const detail = `Protective-stop client order ID ${stopOrderClientId} is already reserved for a different order`;
        this.recordApiError({
          endpoint: "DELTA_ORDER_API_URL",
          method: "POST",
          message: detail
        });
        return jsonResponse({ error: detail }, 409);
      }
      if (
        reservation.attempt.status !== "success" ||
        !Number.isSafeInteger(stopOrderId) ||
        stopOrderId < 1
      ) {
        const detail = `Protective-stop attempt ${reservation.attempt.id} is ${reservation.attempt.status}; manual reconciliation is required`;
        this.recordApiError({
          endpoint: "DELTA_ORDER_API_URL",
          method: "POST",
          message: detail
        });
        return jsonResponse({
          accepted: true,
          duplicate: true,
          reconciliationRequired: true,
          protectiveStopStatus: reservation.attempt.status
        }, 202);
      }
    } else {
      const attemptId = reservation.attempt.id;
      let upstream;
      try {
        upstream = await fetch(
          configuredEndpoint(this.env, "DELTA_ORDER_API_URL", "https:"),
          {
            method: "POST",
            headers: {
              accept: "application/json",
              "content-type": "application/json",
              "x-api-key": apiKey
            },
            body: JSON.stringify(stopOrder)
          }
        );
      } catch (error) {
        this.finalizeDeltaOrderAttempt(
          attemptId,
          "unknown",
          null,
          null,
          error instanceof Error ? error.message : "Gateway request failed"
        );
        console.error("Delta stop-loss request failed", eventOrderId, error);
        return jsonResponse({ error: "Stop-loss gateway request failed; outcome may be unknown" }, 502);
      }

      let responseText;
      try {
        responseText = await upstream.text();
      } catch (error) {
        this.finalizeDeltaOrderAttempt(
          attemptId,
          "unknown",
          upstream.status,
          null,
          error instanceof Error ? error.message : "Could not read the gateway response"
        );
        console.error("Could not read Delta stop-loss response", eventOrderId, error);
        return jsonResponse({ error: "Could not read the stop-loss gateway response" }, 502);
      }
      let responseBody;
      try {
        responseBody = JSON.parse(responseText);
      } catch {
        this.finalizeDeltaOrderAttempt(
          attemptId,
          "unknown",
          upstream.status,
          responseText,
          "Gateway returned invalid JSON"
        );
        return jsonResponse({ error: "Stop-loss gateway returned invalid JSON" }, 502);
      }
      stopOrderId = Number(responseBody?.result?.id);
      const accepted = upstream.ok &&
        responseBody?.success === true &&
        Number.isSafeInteger(stopOrderId) &&
        stopOrderId > 0;
      if (!accepted) {
        const error = typeof responseBody?.error === "string"
          ? responseBody.error
          : `Stop-loss gateway returned HTTP ${upstream.status} or an unexpected response`;
        const explicitRejection = (!upstream.ok && upstream.status < 500) ||
          (upstream.ok && responseBody?.success === false &&
            typeof responseBody?.error === "string");
        this.finalizeDeltaOrderAttempt(
          attemptId,
          explicitRejection ? "error" : "unknown",
          upstream.status,
          responseText,
          error,
          Number.isSafeInteger(stopOrderId) && stopOrderId > 0 ? stopOrderId : null
        );
        console.error("Delta stop-loss was not confirmed", eventOrderId, upstream.status, error);
        return jsonResponse({ error }, 502);
      }
      this.finalizeDeltaOrderAttempt(
        attemptId,
        "success",
        upstream.status,
        responseText,
        null,
        stopOrderId
      );
    }

    try {
      this.sql.exec(
        `INSERT INTO exchange_protective_stops (
          entry_order_id, stop_order_id, client_order_id, resolution, pivot_lookback,
          trade_side, size, entry_price, stop_price, desired_stop_price, best_price,
          stop_mode, trail_type, trail_started_candle, last_trail_candle_start,
          next_update_at, last_stop_error, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'initial', ?, NULL, NULL, 0, NULL, 'active', ?, ?)`,
        eventOrderId,
        stopOrderId,
        event.client_order_id,
        strategy.resolution,
        strategy.pivotLookback,
        isLong ? "long" : "short",
        filledSize,
        entryPrice,
        stopPrice,
        stopPrice,
        entryPrice,
        strategy.candleTrailingStartAtPercent === undefined ? "percent" : "candle",
        now,
        now
      );
    } catch (error) {
      console.error("Could not record the confirmed Delta stop-loss", eventOrderId, error);
      return jsonResponse({ error: "Stop-loss was placed but could not be recorded" }, 500);
    }
    this.exchangeProtectiveStopCache.set(String(eventOrderId), {
      entry_order_id: eventOrderId,
      stop_order_id: stopOrderId,
      client_order_id: event.client_order_id,
      resolution: strategy.resolution,
      pivot_lookback: strategy.pivotLookback,
      trade_side: isLong ? "long" : "short",
      size: filledSize,
      entry_price: entryPrice,
      stop_price: stopPrice,
      desired_stop_price: stopPrice,
      best_price: entryPrice,
      stop_mode: "initial",
      trail_type: strategy.candleTrailingStartAtPercent === undefined ? "percent" : "candle",
      trail_started_candle: null,
      last_trail_candle_start: null,
      next_update_at: 0,
      last_stop_error: null,
      status: "active",
      created_at: now,
      updated_at: now
    });
    this.lastExchangeStopSnapshotAt.set(String(eventOrderId), now);
    this.ensureConnected().catch(error => {
      console.error("Could not start BTCUSD feed for protective-stop management", error);
    });

    return jsonResponse({
      accepted: true,
      stopLoss: {
        status: "active",
        entryOrderId: eventOrderId,
        stopOrderId,
        size: filledSize,
        stopLimitPrice: String(stopPrice),
        initialStopSource: usedEntryPriceFallback ? "entry_price_fallback" : "entry_candle"
      }
    }, 202);
  }

  async exchangeEntryCandle(event, strategy) {
    const rawTimestamp = Number(event.timestamp);
    const timestampSeconds = Number.isFinite(rawTimestamp) && rawTimestamp > 0
      ? Math.floor(rawTimestamp > 1e14
        ? rawTimestamp / 1e6
        : rawTimestamp > 1e11
          ? rawTimestamp / 1e3
          : rawTimestamp)
      : Math.floor(Date.parse(event.updated_at ?? event.created_at) / 1000);
    if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) return null;

    const candleSeconds = Number.parseInt(strategy.resolution, 10) * 60;
    const candleStart = Math.floor(timestampSeconds / candleSeconds) * candleSeconds;
    let candles;
    try {
      candles = await fetchDeltaCandles(
        this.env,
        strategy.resolution,
        candleStart,
        candleStart + candleSeconds
      );
    } catch (error) {
      console.error("Could not fetch the filled order's entry candle", error);
      return null;
    }
    const candle = candles?.find(item => Number(item.time) === candleStart);
    if (!candle) return null;
    const high = Number(candle.high);
    const low = Number(candle.low);
    return Number.isFinite(high) && Number.isFinite(low) ? { high, low } : null;
  }

  reserveDeltaOrderAttempt(order, levelKey = null) {
    const attemptId = crypto.randomUUID();
    const now = Date.now();
    let existing;
    this.state.storage.transactionSync(() => {
      existing = this.sql.exec(
        `SELECT id, status, exchange_order_id, response_payload, request_payload
         FROM exchange_order_attempts WHERE client_order_id = ?`,
        order.client_order_id
      ).toArray()[0];
      if (existing) return;
      this.sql.exec(
        `INSERT INTO exchange_order_attempts (
          id, client_order_id, level_key, request_payload, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'submitting', ?, ?)`,
        attemptId,
        order.client_order_id,
        levelKey,
        JSON.stringify(order),
        now,
        now
      );
    });
    return existing
      ? { duplicate: true, attempt: existing }
      : { duplicate: false, attempt: { id: attemptId, status: "submitting" } };
  }

  finalizeDeltaOrderAttempt(
    attemptId,
    status,
    httpStatus,
    responsePayload,
    errorMessage,
    exchangeOrderId = null
  ) {
    return this.sql.exec(
      `UPDATE exchange_order_attempts
       SET status = CASE WHEN status = 'filled' THEN status ELSE ? END,
           http_status = ?, response_payload = ?, error_message = ?,
           exchange_order_id = COALESCE(?, exchange_order_id), updated_at = ?
       WHERE id = ? AND status IN ('submitting', 'filled')`,
      status,
      httpStatus,
      responsePayload,
      errorMessage,
      exchangeOrderId,
      Date.now(),
      attemptId
    ).rowsWritten > 0;
  }

  async latestAutomaticSwingCandidates(strategy, currentLtp, nowSeconds) {
    const candleSeconds = Number.parseInt(strategy.resolution, 10) * 60;
    const currentCandleStart = Math.floor(nowSeconds / candleSeconds) * candleSeconds;
    const windowStart = currentCandleStart - 24 * 60 * 60;
    const sourceCandles = await fetchDeltaCandles(
      this.env,
      strategy.resolution,
      windowStart,
      nowSeconds + 1
    );
    if (!sourceCandles) {
      throw new Error(`Unable to load ${strategy.resolution} candles for automatic entries`);
    }

    const candles = sourceCandles.map(candle => ({
      time: Number(candle.time),
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
      volume: Number(candle.volume)
    }));
    if (candles.some(candle =>
      !Number.isSafeInteger(candle.time) ||
      ![candle.open, candle.high, candle.low, candle.close, candle.volume]
        .every(Number.isFinite)
    )) {
      throw new Error(`Delta returned invalid ${strategy.resolution} candles for automatic entries`);
    }

    const completedCandles = candles.filter(candle => candle.time < currentCandleStart);
    const expectedCandleCount = (24 * 60 * 60) / candleSeconds;
    const firstCandleTime = completedCandles[0]?.time;
    const latestCandleTime = completedCandles.at(-1)?.time;
    if (
      completedCandles.length < Math.ceil(expectedCandleCount * 0.9) ||
      firstCandleTime > windowStart + candleSeconds * 2 ||
      currentCandleStart - latestCandleTime > candleSeconds * 2
    ) {
      throw new Error(`Incomplete ${strategy.resolution} candle history; automatic entries were skipped`);
    }
    let fiveMinuteCandles = null;
    if (strategy.resolution === "1m") {
      const fiveMinuteSeconds = 5 * 60;
      const fiveMinuteCandleStart = Math.floor(nowSeconds / fiveMinuteSeconds) * fiveMinuteSeconds;
      const fiveMinuteWindowStart = fiveMinuteCandleStart - 24 * 60 * 60;
      const sourceFiveMinuteCandles = await fetchDeltaCandles(
        this.env,
        "5m",
        fiveMinuteWindowStart,
        nowSeconds + 1
      );
      if (!sourceFiveMinuteCandles) {
        throw new Error("Unable to load 5m candles for automatic entries");
      }
      fiveMinuteCandles = sourceFiveMinuteCandles.map(candle => ({
        time: Number(candle.time),
        open: Number(candle.open),
        high: Number(candle.high),
        low: Number(candle.low),
        close: Number(candle.close),
        volume: Number(candle.volume)
      }));
      if (fiveMinuteCandles.some(candle =>
        !Number.isSafeInteger(candle.time) ||
        ![candle.open, candle.high, candle.low, candle.close, candle.volume]
          .every(Number.isFinite)
      )) {
        throw new Error("Delta Exchange returned invalid 5m candles for automatic entries");
      }
      fiveMinuteCandles = fiveMinuteCandles.filter(
        candle => candle.time < fiveMinuteCandleStart
      );
      const expectedFiveMinuteCount = (24 * 60 * 60) / fiveMinuteSeconds;
      if (
        fiveMinuteCandles.length < Math.ceil(expectedFiveMinuteCount * 0.9) ||
        fiveMinuteCandles[0]?.time > fiveMinuteWindowStart + fiveMinuteSeconds * 2 ||
        fiveMinuteCandleStart - fiveMinuteCandles.at(-1)?.time > fiveMinuteSeconds * 2
      ) {
        throw new Error("Incomplete 5m candle history; automatic entries were skipped");
      }
    }
    const swings = findLiquiditySwings(
      completedCandles,
      strategy.pivotLookback,
      completedCandles.length
    );
    const latestHigh = latestUnbrokenSwing(swings.highs);
    const latestLow = latestUnbrokenSwing(swings.lows);
    const oneMinuteSwingOrderBlocks = findSwingOrderBlocks(
      completedCandles,
      strategy.pivotLookback
    );
    const oneMinuteInternalOrderBlocks = findInternalOrderBlocks(completedCandles, 2);
    const oneMinuteOrderBlocks = [
      ...oneMinuteSwingOrderBlocks,
      ...oneMinuteInternalOrderBlocks
    ];
    const fiveMinuteOrderBlocks = fiveMinuteCandles
      ? [
          ...findSwingOrderBlocks(fiveMinuteCandles, 14),
          ...findInternalOrderBlocks(fiveMinuteCandles, 2)
        ]
      : [];
    const validHigh = latestHigh
      ? validateLiquiditySwingOrderBlockGap(
          { side: "high", level: latestHigh.level },
          oneMinuteOrderBlocks,
          fiveMinuteOrderBlocks
        ).valid
      : false;
    const validLow = latestLow
      ? validateLiquiditySwingOrderBlockGap(
          { side: "low", level: latestLow.level },
          oneMinuteOrderBlocks,
          fiveMinuteOrderBlocks
        ).valid
      : false;
    return [
      ...(latestHigh && validHigh && latestHigh.level > currentLtp
        ? [{ ...latestHigh, swingSide: "high" }]
        : []),
      ...(latestLow && validLow && latestLow.level < currentLtp
        ? [{ ...latestLow, swingSide: "low" }]
        : [])
    ].map(swing => ({
      ...swing,
      strategy,
      levelKey: `auto-swing:BTCUSD:${strategy.resolution}:${strategy.pivotLookback}:${swing.swingSide}:${swing.pivotTime}`
    }));
  }

  async cancelStaleAutomaticSwingOrders(activeKeys) {
    const attempts = this.sql.exec(
      `SELECT id, level_key, request_payload, status, http_status,
              response_payload, exchange_order_id, cancel_status
       FROM exchange_order_attempts
       WHERE level_key LIKE 'auto-swing:%'
       ORDER BY created_at ASC`
    ).toArray();

    for (const attempt of attempts) {
      if (activeKeys.has(attempt.level_key)) continue;
      if (
        !["submitting", "success", "unknown"].includes(attempt.status) &&
        !(attempt.status === "error" && attempt.http_status >= 500)
      ) {
        continue;
      }

      const match = /^auto-swing:BTCUSD:(1m|15m):14:(high|low):\d+$/.exec(attempt.level_key);
      if (!match) {
        this.recordApiError({
          endpoint: "DELTA_ORDER_API_URL",
          method: "DELETE",
          message: `Could not identify stale automatic order level ${attempt.level_key}`
        });
        continue;
      }
      let order;
      try {
        order = JSON.parse(attempt.request_payload);
      } catch {
        order = null;
      }
      if (!order || !["buy", "sell"].includes(order.side)) {
        this.recordApiError({
          endpoint: "DELTA_ORDER_API_URL",
          method: "DELETE",
          message: `Could not read the recorded automatic order ${attempt.id}`
        });
        continue;
      }
      if (attempt.cancel_status === "success") continue;
      if (attempt.cancel_status !== null) continue;

      let exchangeOrderId = attempt.exchange_order_id;
      if (!Number.isSafeInteger(exchangeOrderId) && attempt.response_payload) {
        try {
          const response = JSON.parse(attempt.response_payload);
          const responseId = Number(response?.result?.id);
          if (Number.isSafeInteger(responseId) && responseId > 0) {
            exchangeOrderId = responseId;
          }
        } catch {
          exchangeOrderId = null;
        }
      }
      if (!Number.isSafeInteger(exchangeOrderId) || exchangeOrderId <= 0) {
        const detail = "Stale automatic order has no confirmed exchange ID; cancellation outcome is unknown";
        this.sql.exec(
          `UPDATE exchange_order_attempts
           SET cancel_status = 'unknown', cancel_error_message = ?, updated_at = ?
           WHERE id = ? AND cancel_status IS NULL`,
          detail,
          Date.now(),
          attempt.id
        );
        this.recordApiError({
          endpoint: "DELTA_ORDER_API_URL",
          method: "DELETE",
          message: detail
        });
        continue;
      }

      await this.cancelDeltaOrder(attempt.id, exchangeOrderId);
    }
  }

  async scanSmcSignals() {
    if (this.env?.SMC_SIGNAL_TEST_ENABLED !== "true") {
      return { enabled: false, recorded: 0 };
    }

    const now = Date.now();
    const loadCompletedCandles = async resolution => {
      const candleSeconds = Number.parseInt(resolution, 10) * 60;
      const end = Math.floor(now / (candleSeconds * 1000)) * candleSeconds;
      const start = end - 24 * 60 * 60;
      const sourceCandles = await fetchDeltaCandles(
        this.env,
        resolution,
        start,
        end
      );
      if (!sourceCandles) {
        throw new Error(`Delta did not return ${resolution} candle history`);
      }

      const candles = sourceCandles.map(candle => ({
        time: Number(candle.time),
        open: Number(candle.open),
        high: Number(candle.high),
        low: Number(candle.low),
        close: Number(candle.close),
        volume: Number(candle.volume)
      }));
      if (candles.some(candle =>
        !Number.isSafeInteger(candle.time) ||
        ![candle.open, candle.high, candle.low, candle.close, candle.volume]
          .every(Number.isFinite)
      )) {
        throw new Error(`Delta returned invalid ${resolution} candle data`);
      }

      const expectedCandleCount = (24 * 60 * 60) / candleSeconds;
      if (
        candles.length < Math.ceil(expectedCandleCount * 0.9) ||
        candles[0]?.time > start + candleSeconds * 2 ||
        end - candles.at(-1)?.time > candleSeconds * 2
      ) {
        throw new Error(`Delta returned incomplete ${resolution} candle history`);
      }
      return candles;
    };

    let signal;
    try {
      const [oneMinuteCandles, fifteenMinuteCandles] = await Promise.all([
        loadCompletedCandles("1m"),
        loadCompletedCandles("15m")
      ]);
      const previouslySignaledFvgs = this.sql.exec(
        `SELECT DISTINCT side, fvg_time AS fvgTime,
          fvg_bottom AS fvgBottom, fvg_top AS fvgTop
         FROM smc_test_signals
         WHERE fvg_time >= ?`,
        oneMinuteCandles[0].time
      ).toArray();
      signal = findSmcRetestSignal(
        oneMinuteCandles,
        fifteenMinuteCandles,
        previouslySignaledFvgs
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "SMC candle scan failed";
      console.error("SMC signal scan failed", error);
      this.recordApiError({
        endpoint: "DELTA_REST_API_URL",
        method: "GET",
        message: `SMC signal-only scan skipped: ${message}`
      });
      return { enabled: true, recorded: 0, skipped: "candle_history_unavailable" };
    }

    if (!signal) {
      return { enabled: true, recorded: 0, skipped: "no_completed_setup" };
    }
    const inserted = this.sql.exec(
      `INSERT OR IGNORE INTO smc_test_signals (
        signal_key, bias, side, signal_time, sweep_time, sweep_level, sweep_extreme,
        mss_time, mss_level, fvg_time, fvg_bottom, fvg_top, entry_price, stop_price,
        target_price, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'signal_only', ?)`,
      signal.signalKey,
      signal.bias,
      signal.side,
      signal.signalTime,
      signal.sweepTime,
      signal.sweepLevel,
      signal.sweepExtreme,
      signal.mssTime,
      signal.mssLevel,
      signal.fvgTime,
      signal.fvgBottom,
      signal.fvgTop,
      signal.entryPrice,
      signal.stopPrice,
      signal.targetPrice,
      now
    );
    return {
      enabled: true,
      recorded: inserted.rowsWritten,
      signalKey: signal.signalKey
    };
  }

  async scanAutomaticSwingEntries() {
    const orderSize = configuredOrderSize(this.env);
    const currentLtp = Number(this.latest?.ltp);
    if (
      !Number.isFinite(currentLtp) ||
      currentLtp <= 0 ||
      Date.now() - this.lastLtpUpdatedAt > 30_000
    ) {
      this.recordApiError({
        endpoint: "/start",
        method: "POST",
        message: "Automatic entries skipped because BTCUSD LTP is not current"
      });
      return { placed: 0, skipped: "stale_ltp" };
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    const candidates = [];
    for (const strategy of PAPER_STRATEGIES) {
      if (
        strategy.resolution === "15m" &&
        this.env?.AUTO_ENTRY_15M14_ENABLED === "false"
      ) {
        continue;
      }
      candidates.push(
        ...await this.latestAutomaticSwingCandidates(strategy, currentLtp, nowSeconds)
      );
    }

    const activeKeys = new Set(candidates.map(candidate => candidate.levelKey));
    await this.cancelStaleAutomaticSwingOrders(activeKeys);
    if (orderSize === null) {
      this.recordApiError({
        endpoint: "/start",
        method: "POST",
        message: "Automatic entries are disabled because DELTA_ORDER_SIZE is invalid"
      });
      return { checked: candidates.length, placed: 0, skipped: "invalid_order_size" };
    }
    let placed = 0;
    for (const candidate of candidates) {
      const orderSide = candidate.swingSide === "high" ? "buy" : "sell";
      const order = createSwingEntryOrderPayload({
        resolution: candidate.strategy.resolution,
        pivotLookback: candidate.strategy.pivotLookback,
        swingSide: candidate.swingSide,
        pivotTime: candidate.pivotTime,
        level: candidate.level,
        size: orderSize
      });
      const response = await this.submitDeltaOrder(order, {
        levelKey: candidate.levelKey
      });
      if (response.ok) {
        placed += 1;
      } else if (response.status === 409) {
        let body;
        try {
          body = await response.clone().json();
        } catch {
          body = null;
        }
        if (body?.duplicateOrder !== true) {
          this.recordApiError({
            endpoint: "DELTA_ORDER_API_URL",
            method: "POST",
            status: 409,
            message: `Automatic ${candidate.strategy.resolution}/14 ${orderSide} entry client ID is already reserved for a different order`
          });
        }
      } else {
        let message = `Automatic ${candidate.strategy.resolution}/14 ${orderSide} entry failed with HTTP ${response.status}`;
        try {
          const body = await response.clone().json();
          if (typeof body?.error === "string") message = body.error;
        } catch {
          message = `Automatic ${candidate.strategy.resolution}/14 ${orderSide} entry returned HTTP ${response.status}`;
        }
        this.recordApiError({
          endpoint: "DELTA_ORDER_API_URL",
          method: "POST",
          status: response.status,
          message
        });
      }
    }
    return { checked: candidates.length, placed };
  }

  async submitDeltaOrder(order, { levelKey = null } = {}) {
    let reservation;
    try {
      reservation = this.reserveDeltaOrderAttempt(order, levelKey);
    } catch (error) {
      console.error("Could not record Delta order attempt; order was not sent", error);
      return jsonResponse(
        { error: "Could not record the order attempt; no order was sent" },
        503
      );
    }
    if (reservation.duplicate) {
      const duplicateOrder = reservation.attempt.request_payload === JSON.stringify(order);
      return exchangeOrderResponse({
        error: "This client_order_id has already been submitted; no new order was sent",
        attemptId: reservation.attempt.id,
        previousStatus: reservation.attempt.status,
        duplicateOrder
      }, 409, reservation.attempt.id, "duplicate");
    }
    const attemptId = reservation.attempt.id;

    let logStatus = "saved";
    const finalizeAttempt = (
      status,
      httpStatus,
      responsePayload,
      errorMessage,
      exchangeOrderId = null
    ) => {
      try {
        const updated = this.finalizeDeltaOrderAttempt(
          attemptId,
          status,
          httpStatus,
          responsePayload,
          errorMessage,
          exchangeOrderId
        );
        if (!updated) {
          logStatus = "incomplete";
          console.error("Delta order attempt record could not be finalized", attemptId);
        }
      } catch (error) {
        logStatus = "incomplete";
        console.error("Could not finalize Delta demo order attempt record", error);
      }
    };

    const apiKey = this.env?.DELTA_API_KEY?.trim();
    if (!apiKey) {
      const error = "Delta API key is not configured on this Worker";
      finalizeAttempt("error", null, null, error);
      return exchangeOrderResponse({ error, attemptId }, 503, attemptId, logStatus);
    }

    let upstream;
    try {
      upstream = await fetch(
        configuredEndpoint(this.env, "DELTA_ORDER_API_URL", "https:"),
        {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "x-api-key": apiKey
          },
          body: JSON.stringify(order)
        }
      );
    } catch (error) {
      console.error("Delta order placement request failed", error);
      finalizeAttempt(
        "unknown",
        null,
        null,
        error instanceof Error ? error.message : "Gateway request failed"
      );
      return exchangeOrderResponse(
        { error: "Gateway request failed; order outcome may be unknown", attemptId },
        502,
        attemptId,
        logStatus
      );
    }

    let responseText;
    try {
      responseText = await upstream.text();
    } catch (error) {
      finalizeAttempt(
        "unknown",
        upstream.status,
        null,
        error instanceof Error ? error.message : "Could not read the gateway response"
      );
      return exchangeOrderResponse(
        { error: "Could not read gateway response; order outcome may be unknown", attemptId },
        502,
        attemptId,
        logStatus
      );
    }

    let responseBody;
    let invalidJson = false;
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      invalidJson = true;
    }
    const responseId = Number(responseBody?.result?.id);
    const exchangeOrderId = Number.isSafeInteger(responseId) && responseId > 0
      ? responseId
      : null;
    const gatewayAccepted = upstream.ok && !invalidJson && responseBody?.success === true;
    const success = gatewayAccepted && exchangeOrderId !== null;
    const explicitRejection = (!upstream.ok && upstream.status < 500) ||
      (upstream.ok && responseBody?.success === false &&
        typeof responseBody?.error === "string");
    const errorMessage = success
      ? null
      : invalidJson
        ? "Gateway returned a non-JSON response"
        : gatewayAccepted
          ? "Gateway accepted the order but did not return an exchange order ID"
        : !upstream.ok
          ? `Gateway returned HTTP ${upstream.status}`
          : typeof responseBody?.error === "string"
            ? responseBody.error
            : "Gateway did not accept the order";
    finalizeAttempt(
      success
        ? "success"
        : explicitRejection && !invalidJson
          ? "error"
          : "unknown",
      upstream.status,
      responseText,
      errorMessage,
      exchangeOrderId
    );
    if (invalidJson) {
      return exchangeOrderResponse(
        { error: "Delta order gateway returned an invalid response", attemptId },
        502,
        attemptId,
        logStatus
      );
    }
    if (!upstream.ok || !success) {
      return exchangeOrderResponse(
        gatewayAccepted
          ? { error: errorMessage, attemptId }
          : responseBody,
        upstream.ok ? 502 : upstream.status,
        attemptId,
        logStatus
      );
    }
    return exchangeOrderResponse(responseBody, upstream.status, attemptId, logStatus);
  }

  async cancelStaleExchangeOrders() {
    const orders = this.sql.exec(
      `SELECT paper_orders.trade_side, paper_orders.resolution,
              paper_orders.pivot_lookback, exchange_order_attempts.id AS attempt_id,
              exchange_order_attempts.response_payload,
              exchange_order_attempts.exchange_order_id,
              exchange_order_attempts.cancel_status
       FROM paper_orders
       JOIN exchange_order_attempts
         ON exchange_order_attempts.source_order_id = paper_orders.id
       WHERE paper_orders.order_type = 'entry'
         AND paper_orders.status = 'cancelled'
         AND (
           exchange_order_attempts.status IN ('success', 'unknown', 'submitting')
           OR (exchange_order_attempts.status = 'error'
             AND exchange_order_attempts.http_status >= 500)
           OR exchange_order_attempts.exchange_order_id IS NOT NULL
         )
       ORDER BY paper_orders.updated_at ASC`
    ).toArray();
    const blockedGroups = new Set();

    for (const order of orders) {
      const group = `${order.resolution}:${order.pivot_lookback}:${order.trade_side}`;
      if (order.cancel_status === "success" || order.cancel_status === "not_open") continue;
      if (order.cancel_status !== null) {
        blockedGroups.add(group);
        continue;
      }

      let exchangeOrderId = order.exchange_order_id;
      if (!Number.isSafeInteger(exchangeOrderId) && order.response_payload) {
        try {
          const response = JSON.parse(order.response_payload);
          const responseId = response?.result?.id;
          if (Number.isSafeInteger(responseId) && responseId > 0) {
            exchangeOrderId = responseId;
          }
        } catch {
          exchangeOrderId = null;
        }
      }

      if (!Number.isSafeInteger(exchangeOrderId) || exchangeOrderId <= 0) {
        blockedGroups.add(group);
        const detail = "Exchange order ID is unavailable; cancellation could not be confirmed";
        this.sql.exec(
          `UPDATE exchange_order_attempts
           SET cancel_status = 'unknown', cancel_error_message = ?, updated_at = ?
           WHERE id = ? AND cancel_status IS NULL`,
          detail,
          Date.now(),
          order.attempt_id
        );
        console.error("Stale Delta order cannot be cancelled", order.attempt_id, detail);
        continue;
      }

      if (!await this.cancelDeltaOrder(order.attempt_id, exchangeOrderId)) {
        blockedGroups.add(group);
      }
    }

    return blockedGroups;
  }

  async cancelDeltaOrder(attemptId, exchangeOrderId) {
    const claimed = this.sql.exec(
      `UPDATE exchange_order_attempts
       SET exchange_order_id = ?, cancel_status = 'submitting',
           cancel_error_message = NULL, updated_at = ?
       WHERE id = ? AND cancel_status IS NULL`,
      exchangeOrderId,
      Date.now(),
      attemptId
    ).rowsWritten;
    if (!claimed) return false;

    const finalizeCancellation = (
      status,
      httpStatus,
      responsePayload,
      errorMessage
    ) => {
      if (status !== "success" && status !== "not_open") {
        this.recordApiError({
          endpoint: "DELTA_ORDER_API_URL",
          method: "DELETE",
          status: httpStatus,
          message: errorMessage ?? "Order cancellation was not confirmed"
        });
      }
      try {
        const updated = this.sql.exec(
          `UPDATE exchange_order_attempts
           SET cancel_status = ?, cancel_http_status = ?,
               cancel_response_payload = ?, cancel_error_message = ?,
               cancelled_at = ?, updated_at = ?
           WHERE id = ? AND cancel_status = 'submitting'`,
          status,
          httpStatus,
          responsePayload,
          errorMessage,
          status === "success" ? Date.now() : null,
          Date.now(),
          attemptId
        ).rowsWritten;
        if (!updated) {
          console.error("Delta cancellation record could not be finalized", attemptId);
          return false;
        }
        return status === "success" || status === "not_open";
      } catch (error) {
        console.error("Could not finalize Delta cancellation record", error);
        return false;
      }
    };

    const apiKey = this.env?.DELTA_API_KEY?.trim();
    if (!apiKey) {
      const error = "Delta API key is not configured on this Worker";
      finalizeCancellation("error", null, null, error);
      return false;
    }

    let upstream;
    try {
      upstream = await fetch(
        configuredEndpoint(this.env, "DELTA_ORDER_API_URL", "https:"),
        {
          method: "DELETE",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "x-api-key": apiKey
          },
          body: JSON.stringify({
            id: exchangeOrderId,
            product_id: DELTA_PRODUCT_ID
          })
        }
      );
    } catch (error) {
      console.error("Delta order cancellation request failed", error);
      finalizeCancellation(
        "unknown",
        null,
        null,
        error instanceof Error ? error.message : "Gateway request failed"
      );
      return false;
    }

    let responseText;
    try {
      responseText = await upstream.text();
    } catch (error) {
      finalizeCancellation(
        "unknown",
        upstream.status,
        null,
        error instanceof Error ? error.message : "Could not read the gateway response"
      );
      return false;
    }

    let responseBody;
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      finalizeCancellation(
        "unknown",
        upstream.status,
        responseText,
        "Gateway returned a non-JSON response; cancellation outcome is unknown"
      );
      return false;
    }

    const alreadyNotOpen = upstream.status === 400 &&
      typeof responseBody?.error === "string" &&
      responseBody.error.includes("(open_order_not_found)");
    if (alreadyNotOpen) {
      return finalizeCancellation(
        "not_open",
        upstream.status,
        responseText,
        "Exchange reports the order is not open; reconcile its fill state before replacement"
      );
    }

    const result = responseBody?.result;
    const orderSize = Number(result?.size);
    const unfilledSize = Number(result?.unfilled_size);
    const fullyUnfilled = Number.isSafeInteger(orderSize) &&
      Number.isSafeInteger(unfilledSize) &&
      orderSize > 0 &&
      unfilledSize === orderSize;
    const cancelled = upstream.ok &&
      responseBody?.success === true &&
      result?.state === "cancelled" &&
      fullyUnfilled;
    const errorMessage = cancelled
      ? null
      : result?.state === "cancelled" && !fullyUnfilled
        ? "Order cancellation reported a fill or omitted unfilled-size details; replacement is held"
        : typeof responseBody?.error === "string"
          ? responseBody.error
          : result?.state
            ? `Cancellation not confirmed; exchange order state is ${result.state}`
            : `Gateway returned HTTP ${upstream.status} without confirming cancellation`;
    return finalizeCancellation(
      cancelled ? "success" : "error",
      upstream.status,
      responseText,
      errorMessage
    );
  }

  initializeDatabase() {
    const remarkMinute = String(Number.parseInt(DEFAULT_PAPER_STRATEGY.resolution, 10));
    const remarkPivot = String(DEFAULT_PAPER_STRATEGY.pivotLookback);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_runtime (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_ltp REAL,
        last_ltp_at INTEGER,
        mark_price REAL,
        change_24h REAL,
        candle_start INTEGER,
        candle_open REAL,
        candle_high REAL,
        candle_low REAL,
        candle_close REAL,
        last_swing_refresh_at INTEGER
      )`);
    this.sql.exec("INSERT OR IGNORE INTO paper_runtime (id) VALUES (1)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_strategy_runtime (
        strategy_key TEXT PRIMARY KEY,
        candle_start INTEGER,
        candle_open REAL,
        candle_high REAL,
        candle_low REAL,
        candle_close REAL,
        last_swing_refresh_at INTEGER
      )`);
    this.sql.exec(
      `INSERT OR IGNORE INTO paper_strategy_runtime (
        strategy_key, candle_start, candle_open, candle_high, candle_low,
        candle_close, last_swing_refresh_at
      )
      SELECT ?, candle_start, candle_open, candle_high, candle_low,
             candle_close, last_swing_refresh_at
      FROM paper_runtime WHERE id = 1`,
      paperStrategyKey(DEFAULT_PAPER_STRATEGY)
    );
    for (const strategy of PAPER_STRATEGIES.slice(1)) {
      this.sql.exec(
        "INSERT OR IGNORE INTO paper_strategy_runtime (strategy_key) VALUES (?)",
        paperStrategyKey(strategy)
      );
    }
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_orders (
        id TEXT PRIMARY KEY,
        level_key TEXT NOT NULL,
        order_type TEXT NOT NULL,
        trade_side TEXT NOT NULL,
        order_side TEXT NOT NULL,
        remark TEXT NOT NULL DEFAULT '',
        resolution TEXT NOT NULL DEFAULT '15m',
        pivot_lookback INTEGER NOT NULL DEFAULT 14,
        price REAL NOT NULL,
        status TEXT NOT NULL,
        pivot_time INTEGER NOT NULL,
        zone_top REAL NOT NULL,
        zone_bottom REAL NOT NULL,
        quantity_btc REAL NOT NULL,
        contract_count INTEGER NOT NULL,
        leverage REAL NOT NULL,
        position_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        executed_at INTEGER,
        UNIQUE (level_key, order_type)
      )`);
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS paper_orders_status_idx ON paper_orders (order_type, status)"
    );
    const orderColumns = this.sql.exec("PRAGMA table_info(paper_orders)").toArray();
    if (!orderColumns.some(column => column.name === "remark")) {
      this.sql.exec("ALTER TABLE paper_orders ADD COLUMN remark TEXT NOT NULL DEFAULT ''");
    }
    if (!orderColumns.some(column => column.name === "resolution")) {
      this.sql.exec("ALTER TABLE paper_orders ADD COLUMN resolution TEXT NOT NULL DEFAULT '15m'");
    }
    if (!orderColumns.some(column => column.name === "pivot_lookback")) {
      this.sql.exec(
        "ALTER TABLE paper_orders ADD COLUMN pivot_lookback INTEGER NOT NULL DEFAULT 14"
      );
    }
    this.sql.exec(
      `UPDATE paper_orders SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = ''`,
      remarkMinute,
      remarkPivot
    );
    this.sql.exec(
      `UPDATE paper_orders SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = lower(trade_side) || '_' || ? || '_' || ?`,
      remarkMinute,
      remarkPivot,
      `${remarkMinute}.0`,
      `${remarkPivot}.0`
    );
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_positions (
        id TEXT PRIMARY KEY,
        level_key TEXT NOT NULL UNIQUE,
        entry_order_id TEXT NOT NULL,
        trade_side TEXT NOT NULL,
        quantity_btc REAL NOT NULL,
        resolution TEXT NOT NULL DEFAULT '15m',
        pivot_lookback INTEGER NOT NULL DEFAULT 14,
        contract_count INTEGER NOT NULL,
        leverage REAL NOT NULL,
        entry_price REAL NOT NULL,
        stop_price REAL NOT NULL,
        remark TEXT NOT NULL DEFAULT '',
        best_price REAL,
        stop_mode TEXT NOT NULL DEFAULT 'initial',
        trail_type TEXT NOT NULL DEFAULT 'percent',
        trail_started_candle INTEGER,
        last_trail_candle_start INTEGER,
        margin_usd REAL NOT NULL,
        status TEXT NOT NULL,
        opened_at INTEGER NOT NULL,
        closed_at INTEGER,
        exit_price REAL,
        exit_reason TEXT,
        realized_pnl_usd REAL
      )`);
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS paper_positions_status_idx ON paper_positions (status)"
    );
    const positionColumnsBeforeRemark =
      this.sql.exec("PRAGMA table_info(paper_positions)").toArray();
    if (!positionColumnsBeforeRemark.some(column => column.name === "remark")) {
      this.sql.exec("ALTER TABLE paper_positions ADD COLUMN remark TEXT NOT NULL DEFAULT ''");
    }
    if (!positionColumnsBeforeRemark.some(column => column.name === "resolution")) {
      this.sql.exec(
        "ALTER TABLE paper_positions ADD COLUMN resolution TEXT NOT NULL DEFAULT '15m'"
      );
    }
    if (!positionColumnsBeforeRemark.some(column => column.name === "pivot_lookback")) {
      this.sql.exec(
        "ALTER TABLE paper_positions ADD COLUMN pivot_lookback INTEGER NOT NULL DEFAULT 14"
      );
    }
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_trades (
        id TEXT PRIMARY KEY,
        position_id TEXT NOT NULL UNIQUE,
        trade_side TEXT NOT NULL,
        remark TEXT NOT NULL DEFAULT '',
        quantity_btc REAL NOT NULL,
        resolution TEXT NOT NULL DEFAULT '15m',
        pivot_lookback INTEGER NOT NULL DEFAULT 14,
        contract_count INTEGER NOT NULL,
        leverage REAL NOT NULL,
        entry_price REAL NOT NULL,
        stop_price REAL NOT NULL,
        exit_price REAL NOT NULL,
        exit_reason TEXT NOT NULL,
        gross_pnl_usd REAL NOT NULL,
        outcome TEXT NOT NULL,
        opened_at INTEGER NOT NULL,
        closed_at INTEGER NOT NULL
      )`);
    const positionColumns = this.sql.exec("PRAGMA table_info(paper_positions)").toArray();
    if (!positionColumns.some(column => column.name === "best_price")) {
      this.sql.exec("ALTER TABLE paper_positions ADD COLUMN best_price REAL");
    }
    if (!positionColumns.some(column => column.name === "stop_mode")) {
      this.sql.exec(
        "ALTER TABLE paper_positions ADD COLUMN stop_mode TEXT NOT NULL DEFAULT 'initial'"
      );
    }
    if (!positionColumns.some(column => column.name === "trail_type")) {
      this.sql.exec(
        "ALTER TABLE paper_positions ADD COLUMN trail_type TEXT NOT NULL DEFAULT 'percent'"
      );
    }
    if (!positionColumns.some(column => column.name === "trail_started_candle")) {
      this.sql.exec("ALTER TABLE paper_positions ADD COLUMN trail_started_candle INTEGER");
    }
    if (!positionColumns.some(column => column.name === "last_trail_candle_start")) {
      this.sql.exec("ALTER TABLE paper_positions ADD COLUMN last_trail_candle_start INTEGER");
    }
    this.sql.exec(
      "UPDATE paper_positions SET best_price = entry_price WHERE best_price IS NULL"
    );
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        level_key TEXT,
        position_id TEXT,
        details TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS smc_test_signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_key TEXT NOT NULL UNIQUE,
        bias TEXT NOT NULL,
        side TEXT NOT NULL,
        signal_time INTEGER NOT NULL,
        sweep_time INTEGER NOT NULL,
        sweep_level REAL NOT NULL,
        sweep_extreme REAL NOT NULL,
        mss_time INTEGER NOT NULL,
        mss_level REAL NOT NULL,
        fvg_time INTEGER NOT NULL,
        fvg_bottom REAL NOT NULL,
        fvg_top REAL NOT NULL,
        entry_price REAL NOT NULL,
        stop_price REAL NOT NULL,
        target_price REAL NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS exchange_order_attempts (
        id TEXT PRIMARY KEY,
        client_order_id TEXT,
        source_order_id TEXT,
        level_key TEXT,
        exchange_order_id INTEGER,
        request_payload TEXT NOT NULL,
        status TEXT NOT NULL,
        http_status INTEGER,
        response_payload TEXT,
        error_message TEXT,
        cancel_status TEXT,
        cancel_http_status INTEGER,
        cancel_response_payload TEXT,
        cancel_error_message TEXT,
        cancelled_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS exchange_protective_stops (
        entry_order_id INTEGER PRIMARY KEY,
        stop_order_id INTEGER NOT NULL UNIQUE,
        client_order_id TEXT NOT NULL UNIQUE,
        resolution TEXT NOT NULL,
        pivot_lookback INTEGER NOT NULL,
        trade_side TEXT NOT NULL,
        size INTEGER NOT NULL,
        entry_price REAL NOT NULL,
        stop_price REAL NOT NULL,
        desired_stop_price REAL,
        best_price REAL,
        stop_mode TEXT NOT NULL DEFAULT 'initial',
        trail_type TEXT NOT NULL DEFAULT 'percent',
        trail_started_candle INTEGER,
        last_trail_candle_start INTEGER,
        next_update_at INTEGER NOT NULL DEFAULT 0,
        last_stop_error TEXT,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
    const protectiveStopColumns =
      this.sql.exec("PRAGMA table_info(exchange_protective_stops)").toArray();
    if (!protectiveStopColumns.some(column => column.name === "desired_stop_price")) {
      this.sql.exec("ALTER TABLE exchange_protective_stops ADD COLUMN desired_stop_price REAL");
    }
    if (!protectiveStopColumns.some(column => column.name === "best_price")) {
      this.sql.exec("ALTER TABLE exchange_protective_stops ADD COLUMN best_price REAL");
    }
    if (!protectiveStopColumns.some(column => column.name === "stop_mode")) {
      this.sql.exec(
        "ALTER TABLE exchange_protective_stops ADD COLUMN stop_mode TEXT NOT NULL DEFAULT 'initial'"
      );
    }
    if (!protectiveStopColumns.some(column => column.name === "trail_type")) {
      this.sql.exec(
        "ALTER TABLE exchange_protective_stops ADD COLUMN trail_type TEXT NOT NULL DEFAULT 'percent'"
      );
    }
    if (!protectiveStopColumns.some(column => column.name === "trail_started_candle")) {
      this.sql.exec("ALTER TABLE exchange_protective_stops ADD COLUMN trail_started_candle INTEGER");
    }
    if (!protectiveStopColumns.some(column => column.name === "last_trail_candle_start")) {
      this.sql.exec(
        "ALTER TABLE exchange_protective_stops ADD COLUMN last_trail_candle_start INTEGER"
      );
    }
    if (!protectiveStopColumns.some(column => column.name === "next_update_at")) {
      this.sql.exec(
        "ALTER TABLE exchange_protective_stops ADD COLUMN next_update_at INTEGER NOT NULL DEFAULT 0"
      );
    }
    if (!protectiveStopColumns.some(column => column.name === "last_stop_error")) {
      this.sql.exec("ALTER TABLE exchange_protective_stops ADD COLUMN last_stop_error TEXT");
    }
    this.sql.exec(
      `UPDATE exchange_protective_stops
       SET desired_stop_price = stop_price WHERE desired_stop_price IS NULL`
    );
    this.sql.exec(
      `UPDATE exchange_protective_stops
       SET best_price = entry_price WHERE best_price IS NULL`
    );
    this.sql.exec("DROP TABLE IF EXISTS exchange_websocket_events");
    const exchangeAttemptColumns =
      this.sql.exec("PRAGMA table_info(exchange_order_attempts)").toArray();
    if (!exchangeAttemptColumns.some(column => column.name === "client_order_id")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN client_order_id TEXT");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "source_order_id")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN source_order_id TEXT");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "level_key")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN level_key TEXT");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "exchange_order_id")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN exchange_order_id INTEGER");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "cancel_status")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN cancel_status TEXT");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "cancel_http_status")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN cancel_http_status INTEGER");
    }
    if (!exchangeAttemptColumns.some(column => column.name === "cancel_response_payload")) {
      this.sql.exec(
        "ALTER TABLE exchange_order_attempts ADD COLUMN cancel_response_payload TEXT"
      );
    }
    if (!exchangeAttemptColumns.some(column => column.name === "cancel_error_message")) {
      this.sql.exec(
        "ALTER TABLE exchange_order_attempts ADD COLUMN cancel_error_message TEXT"
      );
    }
    if (!exchangeAttemptColumns.some(column => column.name === "cancelled_at")) {
      this.sql.exec("ALTER TABLE exchange_order_attempts ADD COLUMN cancelled_at INTEGER");
    }
    this.sql.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS exchange_order_attempts_source_order_idx
       ON exchange_order_attempts (source_order_id)
       WHERE source_order_id IS NOT NULL`
    );
    this.sql.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS exchange_order_attempts_client_order_idx
       ON exchange_order_attempts (client_order_id)
       WHERE client_order_id IS NOT NULL`
    );
    const legacyAttempts = this.sql.exec(
      `SELECT id, request_payload FROM exchange_order_attempts
       WHERE client_order_id IS NULL ORDER BY created_at ASC`
    ).toArray();
    for (const attempt of legacyAttempts) {
      let clientOrderId;
      try {
        clientOrderId = JSON.parse(attempt.request_payload)?.client_order_id;
      } catch {
        clientOrderId = null;
      }
      if (typeof clientOrderId !== "string" || clientOrderId.length === 0) continue;
      const existing = this.sql.exec(
        "SELECT id FROM exchange_order_attempts WHERE client_order_id = ?",
        clientOrderId
      ).toArray()[0];
      if (!existing) {
        this.sql.exec(
          "UPDATE exchange_order_attempts SET client_order_id = ? WHERE id = ?",
          clientOrderId,
          attempt.id
        );
      }
    }
    this.sql.exec(
      `CREATE INDEX IF NOT EXISTS exchange_order_attempts_level_status_idx
       ON exchange_order_attempts (level_key, status)`
    );
    const tradeColumns = this.sql.exec("PRAGMA table_info(paper_trades)").toArray();
    if (!tradeColumns.some(column => column.name === "exit_reason")) {
      this.sql.exec(
        "ALTER TABLE paper_trades ADD COLUMN exit_reason TEXT NOT NULL DEFAULT 'stop_loss'"
      );
    }
    if (!tradeColumns.some(column => column.name === "remark")) {
      this.sql.exec("ALTER TABLE paper_trades ADD COLUMN remark TEXT NOT NULL DEFAULT ''");
    }
    if (!tradeColumns.some(column => column.name === "resolution")) {
      this.sql.exec(
        "ALTER TABLE paper_trades ADD COLUMN resolution TEXT NOT NULL DEFAULT '15m'"
      );
    }
    if (!tradeColumns.some(column => column.name === "pivot_lookback")) {
      this.sql.exec(
        "ALTER TABLE paper_trades ADD COLUMN pivot_lookback INTEGER NOT NULL DEFAULT 14"
      );
    }
    this.sql.exec(
      `UPDATE paper_positions SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = ''`,
      remarkMinute,
      remarkPivot
    );
    this.sql.exec(
      `UPDATE paper_trades SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = ''`,
      remarkMinute,
      remarkPivot
    );
    this.sql.exec(
      `UPDATE paper_positions SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = lower(trade_side) || '_' || ? || '_' || ?`,
      remarkMinute,
      remarkPivot,
      `${remarkMinute}.0`,
      `${remarkPivot}.0`
    );
    this.sql.exec(
      `UPDATE paper_trades SET remark = lower(trade_side) || '_' || ? || '_' || ?
       WHERE remark = lower(trade_side) || '_' || ? || '_' || ?`,
      remarkMinute,
      remarkPivot,
      `${remarkMinute}.0`,
      `${remarkPivot}.0`
    );
  }

  readRuntime() {
    return this.sql.exec("SELECT * FROM paper_runtime WHERE id = 1").toArray()[0];
  }

  readStrategyRuntime(strategy) {
    return this.sql.exec(
      "SELECT * FROM paper_strategy_runtime WHERE strategy_key = ?",
      paperStrategyKey(strategy)
    ).toArray()[0];
  }

  async ensureConnected() {
    if (this.startPromise) return this.startPromise;

    this.startPromise = (async () => {
      if (!this.latest || Date.now() - this.lastLtpUpdatedAt > 30_000) {
        await this.loadInitialTicker();
      }
      for (const strategy of PAPER_STRATEGIES) {
        const key = paperStrategyKey(strategy);
        const refreshedAt = this.lastStopCandleRefreshAt.get(key) ?? 0;
        if (Date.now() - refreshedAt >= strategy.refreshIntervalMs) {
          await this.refreshStopCandles(strategy);
        }
      }
      if (this.socket?.readyState !== WebSocket.OPEN && !this.reconnectTimer) {
        await this.connectWebSocket();
      }
      if (!this.alarmScheduled) {
        const existingAlarm = await this.state.storage.getAlarm();
        if (existingAlarm === null) {
          await this.state.storage.setAlarm(Date.now() + PAPER_ALARM_MS);
        }
        this.alarmScheduled = true;
      }
    })();

    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  async loadInitialTicker() {
    try {
      const deltaRestUrl = configuredEndpoint(this.env, "DELTA_REST_API_URL", "https:");
      const response = await fetch(`${deltaRestUrl}/v2/tickers/BTCUSD`, {
        headers: {
          accept: "application/json",
          "user-agent": "btc-ltp-dashboard/1.0"
        }
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
        console.error("Delta REST bootstrap returned a non-JSON response", response.status);
        this.recordApiError({
          endpoint: "/v2/tickers/BTCUSD",
          method: "GET",
          status: response.status,
          message: "Delta REST bootstrap returned a non-JSON response"
        });
        return;
      }
      const body = await response.json();
      if (!body.success || !body.result) {
        console.error("Delta REST bootstrap returned no BTCUSD ticker");
        this.recordApiError({
          endpoint: "/v2/tickers/BTCUSD",
          method: "GET",
          status: response.status,
          message: "Delta REST bootstrap returned no BTCUSD ticker"
        });
        return;
      }
      this.updateTicker(body.result);
    } catch (error) {
      console.error("Delta REST bootstrap failed", error);
      this.recordApiError({
        endpoint: "/v2/tickers/BTCUSD",
        method: "GET",
        message: error instanceof Error ? error.message : "Delta REST bootstrap failed"
      });
    }
  }

  async connectWebSocket() {
    if (
      this.socket?.readyState === WebSocket.OPEN ||
      this.socket?.readyState === WebSocket.CONNECTING
    ) return;

    try {
      const socket = new WebSocket(
        configuredEndpoint(this.env, "DELTA_PUBLIC_WS_URL", "wss:")
      );
      this.socket = socket;
      socket.addEventListener("open", () => {
        if (this.socket !== socket) return;
        socket.send(JSON.stringify({
          type: "subscribe",
          payload: {
            channels: [
              { name: "trades", symbols: ["BTCUSD"] },
              { name: "ticker", symbols: ["BTCUSD"] }
            ]
          }
        }));
        this.startKeepAlive();
      });
      socket.addEventListener("message", event => {
        if (this.socket === socket) this.handleMessage(event.data);
      });
      socket.addEventListener("close", event => {
        if (this.socket !== socket) return;
        if (event.code !== 1000) {
          this.recordApiError({
            endpoint: "DELTA_PUBLIC_WS_URL",
            method: "WEBSOCKET",
            status: event.code,
            message: "Delta market-data WebSocket closed unexpectedly"
          });
        }
        this.scheduleReconnect();
      });
      socket.addEventListener("error", () => {
        if (this.socket === socket) {
          this.recordApiError({
            endpoint: "DELTA_PUBLIC_WS_URL",
            method: "WEBSOCKET",
            message: "Delta market-data WebSocket reported an error"
          });
          this.scheduleReconnect();
        }
      });
    } catch (error) {
      console.error("Delta WebSocket connection failed", error);
      this.recordApiError({
        endpoint: "DELTA_PUBLIC_WS_URL",
        method: "WEBSOCKET",
        message: error instanceof Error ? error.message : "Delta WebSocket connection failed"
      });
      this.scheduleReconnect();
    }
  }

  handleMessage(raw) {
    try {
      const message = JSON.parse(raw);

      if (message.type === "trades" && message.sy === "BTCUSD") {
        this.updateTicker({
          symbol: message.sy,
          ltp: message.p,
          timestamp: message.t
        }, true);
        return;
      }

      if (message.type === "ticker") {
        for (const ticker of message.d ?? []) {
          if (ticker.s !== "BTCUSD") continue;
          this.updateMarkPrice(ticker.m);
        }
        return;
      }

      const payload = message.data ?? message.payload ?? message;
      if (Array.isArray(payload)) {
        payload.forEach(ticker => this.updateTicker(ticker));
        return;
      }
      if (payload.symbol === "BTCUSD") {
        this.updateTicker(payload);
      }
    } catch (error) {
      console.error("Invalid Delta WebSocket message", error);
      this.recordApiError({
        endpoint: "DELTA_PUBLIC_WS_URL",
        method: "WEBSOCKET",
        message: error instanceof Error ? error.message : "Invalid Delta WebSocket message"
      });
    }
  }

  updateTicker(ticker, isTrade = false) {
    const ltp = firstNumber(
      ticker.ltp,
      ticker.last_price,
      ticker.close
    );
    if (ltp === null) return;

    this.latest = {
      symbol: "BTCUSD",
      ltp,
      mark_price: numberOrNull(ticker.mark_price) ?? this.latest?.mark_price ?? null,
      change_24h: numberOrNull(ticker.ltp_change_24h) ?? this.latest?.change_24h ?? null,
      timestamp: toIsoTimestamp(ticker.timestamp) ?? new Date().toISOString()
    };

    const now = Date.now();
    this.lastLtpUpdatedAt = now;
    if (isTrade) this.processMarketTick(ltp, now);
    this.broadcastLatest();
  }

  updateMarkPrice(value) {
    const markPrice = numberOrNull(value);
    if (markPrice === null || !this.latest) return;

    this.latest = { ...this.latest, mark_price: markPrice };
    this.broadcastLatest();
  }

  flushRuntimeSnapshot(now) {
    if (now - this.lastRuntimeSnapshotAt < RUNTIME_SNAPSHOT_INTERVAL_MS) return;

    const updatedRuntimes = [];
    const updatedPositions = [];
    let updatedRuntimeCandle = null;
    this.state.storage.transactionSync(() => {
      for (const strategy of PAPER_STRATEGIES) {
        const key = paperStrategyKey(strategy);
        const runtime = this.strategyRuntimeCache.get(key);
        const persisted = this.persistedStrategyRuntimeCache.get(key);
        const fields = [
          "candle_start", "candle_open", "candle_high", "candle_low",
          "candle_close", "last_swing_refresh_at"
        ];
        if (fields.every(field => runtime[field] === persisted[field])) continue;
        this.sql.exec(
          `UPDATE paper_strategy_runtime
           SET candle_start = ?, candle_open = ?, candle_high = ?, candle_low = ?,
               candle_close = ?, last_swing_refresh_at = ?
           WHERE strategy_key = ?`,
          runtime.candle_start,
          runtime.candle_open,
          runtime.candle_high,
          runtime.candle_low,
          runtime.candle_close,
          runtime.last_swing_refresh_at,
          key
        );
        updatedRuntimes.push([key, runtime]);
      }

      const candleFields = [
        "candle_start", "candle_open", "candle_high", "candle_low", "candle_close"
      ];
      if (candleFields.some(field =>
        this.runtime[field] !== this.persistedRuntimeCandle[field]
      )) {
        this.sql.exec(
          `UPDATE paper_runtime
           SET candle_start = ?, candle_open = ?, candle_high = ?, candle_low = ?,
               candle_close = ?
           WHERE id = 1`,
          this.runtime.candle_start,
          this.runtime.candle_open,
          this.runtime.candle_high,
          this.runtime.candle_low,
          this.runtime.candle_close
        );
        updatedRuntimeCandle = Object.fromEntries(
          candleFields.map(field => [field, this.runtime[field]])
        );
      }

      for (const position of this.openPositionCache.values()) {
        const persisted = this.persistedPositionCache.get(position.id);
        const changed = !persisted || [
          "best_price", "stop_price", "stop_mode",
          "trail_started_candle", "last_trail_candle_start"
        ].some(field => position[field] !== persisted[field]);
        const lastSnapshotAt = this.lastPositionSnapshotAt.get(position.id) ?? 0;
        if (changed && now - lastSnapshotAt >= POSITION_SNAPSHOT_INTERVAL_MS) {
          this.persistPositionSnapshot(position, now);
          updatedPositions.push(position);
        }
      }
    });

    for (const [key, runtime] of updatedRuntimes) {
      this.persistedStrategyRuntimeCache.set(key, { ...runtime });
    }
    if (updatedRuntimeCandle) this.persistedRuntimeCandle = updatedRuntimeCandle;
    for (const position of updatedPositions) {
      this.persistedPositionCache.set(position.id, { ...position });
      this.lastPositionSnapshotAt.set(position.id, now);
    }
    this.lastRuntimeSnapshotAt = now;
  }

  persistPositionSnapshot(position, now) {
    const persisted = this.persistedPositionCache.get(position.id);
    this.sql.exec(
      `UPDATE paper_positions
       SET best_price = ?, stop_price = ?, stop_mode = ?,
           trail_started_candle = ?, last_trail_candle_start = ?
       WHERE id = ? AND status = 'open'`,
      position.best_price,
      position.stop_price,
      position.stop_mode,
      position.trail_started_candle,
      position.last_trail_candle_start,
      position.id
    );
    if (!persisted || persisted.stop_price !== position.stop_price) {
      this.sql.exec(
        `UPDATE paper_orders SET price = ?, updated_at = ?
         WHERE id = ? AND order_type = 'stop' AND status = 'pending'`,
        position.stop_price,
        now,
        `stop:${position.id}`
      );
    }
  }

  processMarketTick(ltp, now) {
    const nowSeconds = Math.floor(now / 1000);
    const candlesByStrategy = new Map();
    for (const strategy of PAPER_STRATEGIES) {
      const candleSeconds = Number.parseInt(strategy.resolution, 10) * 60;
      const candleStart = Math.floor(nowSeconds / candleSeconds) * candleSeconds;
      const key = paperStrategyKey(strategy);
      const previous = this.marketCandleCache.get(key);
      const hasCurrentCandle = previous.candleStart === candleStart;
      const completedCandle = hasCurrentCandle
        ? previous.completedCandle
        : previous.candleStart !== null
        ? {
            time: previous.candleStart,
            high: previous.candle.high,
            low: previous.candle.low
          }
        : null;
      const candle = hasCurrentCandle
        ? {
            open: previous.candle.open,
            high: Math.max(previous.candle.high, ltp),
            low: Math.min(previous.candle.low, ltp),
            close: ltp
          }
        : { open: ltp, high: ltp, low: ltp, close: ltp };
      candlesByStrategy.set(key, {
        candleStart,
        candle,
        completedCandle
      });
    }
    this.marketCandleCache = candlesByStrategy;
    this.scheduleExchangeProtectiveStopUpdates(ltp, now, candlesByStrategy);
  }

  openPaperPosition(order, candle, now, strategy) {
    let stopPrice;
    if (strategy.maxInitialStopLossPercent === undefined) {
      stopPrice = order.trade_side === "long" ? candle.low : candle.high;
    } else {
      const stopDistance = order.price * strategy.maxInitialStopLossPercent / 100;
      const maxLossStop = order.trade_side === "long"
        ? order.price - stopDistance
        : order.price + stopDistance;
      const candleExtreme = order.trade_side === "long" ? candle.low : candle.high;
      const candleStopIsProtective = order.trade_side === "long"
        ? candleExtreme < order.price
        : candleExtreme > order.price;
      stopPrice = !Number.isFinite(candleExtreme)
        ? Number.NaN
        : !candleStopIsProtective
          ? maxLossStop
          : order.trade_side === "long"
            ? Math.max(candleExtreme, maxLossStop)
            : Math.min(candleExtreme, maxLossStop);
    }
    const validStop = order.trade_side === "long"
      ? stopPrice < order.price
      : stopPrice > order.price;

    if (!validStop) {
      this.state.storage.transactionSync(() => {
        this.sql.exec(
          "UPDATE paper_orders SET status = 'rejected', updated_at = ? WHERE id = ?",
          now,
          order.id
        );
        this.recordPaperEvent("entry_rejected", order.level_key, null, {
          reason: "Trigger candle extreme did not provide a protective stop",
          entryPrice: order.price,
          stopPrice
        }, now);
      });
      this.pendingEntryCache.delete(order.id);
      return;
    }

    const positionId = `position:${order.id}`;
    const contractCount = Math.round(
      PAPER_CONFIG.positionSizeBtc / PAPER_CONFIG.contractSizeBtc
    );
    const marginUsd = order.price * PAPER_CONFIG.positionSizeBtc / PAPER_CONFIG.leverage;
    const trailType = strategy.candleTrailingStartAtPercent === undefined
      ? "percent"
      : "candle";
    this.state.storage.transactionSync(() => {
      this.sql.exec(
        `UPDATE paper_orders
         SET status = 'filled', position_id = ?, executed_at = ?, updated_at = ?
         WHERE id = ?`,
        positionId,
        now,
        now,
        order.id
      );
      this.sql.exec(
        `INSERT INTO paper_positions (
          id, level_key, entry_order_id, trade_side, remark, resolution, pivot_lookback,
          quantity_btc, contract_count, leverage, entry_price, stop_price, best_price,
          stop_mode, trail_type, trail_started_candle, last_trail_candle_start,
          margin_usd, status, opened_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'initial', ?, NULL, NULL, ?, 'open', ?)`,
        positionId,
        order.level_key,
        order.id,
        order.trade_side,
        order.remark || paperTradeRemark(order.trade_side, strategy),
        strategy.resolution,
        strategy.pivotLookback,
        PAPER_CONFIG.positionSizeBtc,
        contractCount,
        PAPER_CONFIG.leverage,
        order.price,
        stopPrice,
        order.price,
        trailType,
        marginUsd,
        now
      );
      this.sql.exec(
        `INSERT INTO paper_orders (
          id, level_key, order_type, trade_side, order_side, remark, resolution,
          pivot_lookback, price, status,
          pivot_time, zone_top, zone_bottom, quantity_btc, contract_count,
          leverage, position_id, created_at, updated_at
        ) VALUES (?, ?, 'stop', ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        `stop:${positionId}`,
        order.level_key,
        order.trade_side,
        order.trade_side === "long" ? "sell" : "buy",
        order.remark || paperTradeRemark(order.trade_side, strategy),
        strategy.resolution,
        strategy.pivotLookback,
        stopPrice,
        order.pivot_time,
        order.zone_top,
        order.zone_bottom,
        PAPER_CONFIG.positionSizeBtc,
        contractCount,
        PAPER_CONFIG.leverage,
        positionId,
        now,
        now
      );
      this.recordPaperEvent("entry_filled", order.level_key, positionId, {
        side: order.trade_side,
        entryPrice: order.price,
        stopPrice,
        quantityBtc: PAPER_CONFIG.positionSizeBtc
      }, now);
    });
    const position = {
      id: positionId,
      level_key: order.level_key,
      entry_order_id: order.id,
      trade_side: order.trade_side,
      remark: order.remark || paperTradeRemark(order.trade_side, strategy),
      resolution: strategy.resolution,
      pivot_lookback: strategy.pivotLookback,
      quantity_btc: PAPER_CONFIG.positionSizeBtc,
      contract_count: contractCount,
      leverage: PAPER_CONFIG.leverage,
      entry_price: order.price,
      stop_price: stopPrice,
      best_price: order.price,
      stop_mode: "initial",
      trail_type: trailType,
      trail_started_candle: null,
      last_trail_candle_start: null,
      margin_usd: marginUsd,
      status: "open",
      opened_at: now
    };
    this.pendingEntryCache.delete(order.id);
    this.openPositionCache.set(positionId, position);
    this.persistedPositionCache.set(positionId, { ...position });
    this.lastPositionSnapshotAt.set(positionId, now);
  }

  applyCompletedCandleToPosition(position, candle) {
    if (
      position.trail_type !== "candle" ||
      position.stop_mode !== "candle_trailing" ||
      position.trail_started_candle === null ||
      candle.time < position.trail_started_candle ||
      (position.last_trail_candle_start !== null &&
        candle.time <= position.last_trail_candle_start)
    ) {
      return position;
    }

    const isLong = position.trade_side === "long";
    const stopPrice = isLong
      ? Math.max(position.stop_price, candle.low)
      : Math.min(position.stop_price, candle.high);
    return {
      ...position,
      stop_price: stopPrice,
      last_trail_candle_start: candle.time
    };
  }

  applyCompletedCandleTrail(strategy, completedCandles, now) {
    if (strategy.candleTrailingStartAtPercent === undefined) return;

    const candles = [...completedCandles].sort((left, right) => left.time - right.time);
    for (const position of [...this.openPositionCache.values()]) {
      if (
        position.resolution !== strategy.resolution ||
        position.pivot_lookback !== strategy.pivotLookback ||
        position.trail_type !== "candle"
      ) {
        continue;
      }

      let updatedPosition = position;
      for (const candle of candles) {
        updatedPosition = this.applyCompletedCandleToPosition(updatedPosition, candle);
      }
      if (updatedPosition === position) continue;

      const currentLtp = this.latest?.ltp;
      const stopped = currentLtp !== null && currentLtp !== undefined &&
        (updatedPosition.trade_side === "long"
          ? currentLtp <= updatedPosition.stop_price
          : currentLtp >= updatedPosition.stop_price);
      if (stopped) {
        this.closePaperPosition(updatedPosition, now);
      } else {
        this.openPositionCache.set(updatedPosition.id, updatedPosition);
      }
    }
  }

  scheduleExchangeProtectiveStopUpdates(ltp, now, candlesByStrategy) {
    if (this.exchangeProtectiveStopCache.size === 0) return;
    const task = this.manageExchangeProtectiveStops(ltp, now, candlesByStrategy);
    this.state.waitUntil(task.catch(error => {
      console.error("Could not manage Delta protective stops", error);
    }));
  }

  async manageExchangeProtectiveStops(ltp, now, candlesByStrategy) {
    for (const [orderKey, position] of this.exchangeProtectiveStopCache) {
      const strategy = findPaperStrategy(position.resolution, position.pivot_lookback);
      if (!strategy) {
        console.error(
          "Unknown strategy on Delta protective stop",
          position.entry_order_id,
          position.resolution,
          position.pivot_lookback
        );
        continue;
      }
      const candleData = candlesByStrategy.get(paperStrategyKey(strategy));
      if (!candleData) continue;

      const updated = this.calculateExchangeProtectiveStop(
        position,
        ltp,
        strategy,
        candleData.candleStart,
        candleData.completedCandle
      );
      const changed = [
        "best_price",
        "desired_stop_price",
        "stop_mode",
        "trail_started_candle",
        "last_trail_candle_start"
      ].some(field => updated[field] !== position[field]);
      if (changed) this.exchangeProtectiveStopCache.set(orderKey, updated);

      const isLong = updated.trade_side === "long";
      const stopNeedsUpdate = updated.stop_price === null ||
        (isLong
          ? updated.desired_stop_price > updated.stop_price + 1e-9
          : updated.desired_stop_price < updated.stop_price - 1e-9);
      if (
        stopNeedsUpdate &&
        shouldAttemptNewExchangeStopTarget(position, updated.desired_stop_price) &&
        now >= updated.next_update_at &&
        !this.exchangeStopUpdatesInFlight.has(orderKey)
      ) {
        this.exchangeStopUpdatesInFlight.add(orderKey);
        const requestPosition = {
          ...updated,
          next_update_at: now + 1_000,
          updated_at: now
        };
        this.exchangeProtectiveStopCache.set(orderKey, requestPosition);
        await this.modifyExchangeProtectiveStop(requestPosition);
        continue;
      }

      const lastSnapshotAt = this.lastExchangeStopSnapshotAt.get(orderKey) ?? 0;
      if (changed && now - lastSnapshotAt >= POSITION_SNAPSHOT_INTERVAL_MS) {
        this.persistExchangeProtectiveStop(updated, now);
      }
    }
  }

  calculateExchangeProtectiveStop(position, ltp, strategy, candleStart, completedCandle) {
    const isLong = position.trade_side === "long";
    const previousBestPrice = position.best_price ?? position.entry_price;
    const bestPrice = isLong
      ? Math.max(previousBestPrice, ltp)
      : Math.min(previousBestPrice, ltp);
    const favorableMovePercent =
      (bestPrice - position.entry_price) / position.entry_price * (isLong ? 100 : -100);
    const usesCandleTrail = position.trail_type === "candle";
    const breakEvenReached = !usesCandleTrail &&
      strategy.breakEvenAtPercent !== null &&
      favorableMovePercent + 1e-9 >= strategy.breakEvenAtPercent;
    const trailingReached = favorableMovePercent + 1e-9 >= (
      usesCandleTrail
        ? strategy.candleTrailingStartAtPercent
        : strategy.trailingStartAtPercent
    );
    const candleBreakevenReached = usesCandleTrail &&
      strategy.candleBreakevenAtPercent !== undefined &&
      favorableMovePercent + 1e-9 >= strategy.candleBreakevenAtPercent;
    let stopMode = position.stop_mode;
    let desiredStopPrice = position.desired_stop_price ?? position.stop_price;
    let trailStartedCandle = position.trail_started_candle;
    let lastTrailCandleStart = position.last_trail_candle_start;

    if (usesCandleTrail) {
      if (stopMode === "initial" && candleBreakevenReached) {
        stopMode = "breakeven";
      }
      if (stopMode !== "candle_trailing" && trailingReached) {
        stopMode = "candle_trailing";
        trailStartedCandle = candleStart;
      } else if (position.stop_mode === "candle_trailing" && completedCandle) {
        const updatedPosition = this.applyCompletedCandleToPosition({
          ...position,
          best_price: bestPrice,
          stop_price: desiredStopPrice,
          trail_started_candle: trailStartedCandle,
          last_trail_candle_start: lastTrailCandleStart
        }, completedCandle);
        desiredStopPrice = updatedPosition.stop_price;
        lastTrailCandleStart = updatedPosition.last_trail_candle_start;
      }
    } else {
      if (stopMode === "initial" && breakEvenReached) {
        stopMode = "breakeven";
        desiredStopPrice = isLong
          ? Math.max(desiredStopPrice, position.entry_price)
          : Math.min(desiredStopPrice, position.entry_price);
      }

      if (trailingReached) {
        stopMode = "trailing";
        const trailDistance = strategy.trailingDistancePercent / 100;
        const trailingStop = isLong
          ? bestPrice * (1 - trailDistance)
          : bestPrice * (1 + trailDistance);
        desiredStopPrice = isLong
          ? Math.max(desiredStopPrice, trailingStop)
          : Math.min(desiredStopPrice, trailingStop);
      }
    }

    desiredStopPrice = applyCandleProfitLock(
      desiredStopPrice,
      position.entry_price,
      favorableMovePercent,
      isLong,
      strategy.candleBreakevenAtPercent,
      strategy.candleBreakevenToPercent
    );
    desiredStopPrice = applyCandleProfitLock(
      desiredStopPrice,
      position.entry_price,
      favorableMovePercent,
      isLong,
      strategy.candleProfitLockAtPercent,
      strategy.candleProfitLockToPercent
    );

    return {
      ...position,
      best_price: bestPrice,
      desired_stop_price: desiredStopPrice,
      stop_mode: stopMode,
      trail_started_candle: trailStartedCandle,
      last_trail_candle_start: lastTrailCandleStart
    };
  }

  async modifyExchangeProtectiveStop(position) {
    const orderKey = String(position.entry_order_id);
    try {
      const recordFailure = error => {
        const latestPosition = this.exchangeProtectiveStopCache.get(orderKey);
        if (!latestPosition) return;
        const now = Date.now();
        const failedPosition = {
          ...latestPosition,
          next_update_at: now + 5_000,
          last_stop_error: error,
          updated_at: now
        };
        this.exchangeProtectiveStopCache.set(orderKey, failedPosition);
        this.persistExchangeProtectiveStop(failedPosition, now);
        this.recordApiError({
          endpoint: "DELTA_ORDER_API_URL",
          method: "PUT",
          message: error
        });
        console.error(
          "Delta trailing stop update failed",
          position.entry_order_id,
          position.stop_order_id,
          error
        );
      };

      const apiKey = this.env?.DELTA_API_KEY?.trim();
      if (!apiKey) {
        recordFailure("Delta API key is not configured on this Worker");
        return;
      }

      const currentPosition = this.exchangeProtectiveStopCache.get(orderKey);
      if (!currentPosition) return;
      const currentPrice = numberOrNull(this.latest?.ltp);
      const stopUpdate = calculateExchangeStopUpdatePrice(
        currentPosition.desired_stop_price,
        currentPosition.stop_price,
        currentPrice,
        currentPosition.trade_side === "long"
      );
      if (!stopUpdate) {
        recordFailure(
          currentPrice === null
            ? "Cannot validate trailing stop without a current BTCUSD price"
            : "Crossed trailing stop cannot be rebased without loosening the active stop"
        );
        return;
      }

      const updatePosition = {
        ...currentPosition,
        desired_stop_price: stopUpdate.stopPrice
      };
      if (stopUpdate.rebased) {
        this.exchangeProtectiveStopCache.set(orderKey, updatePosition);
        console.warn(
          "Rebased crossed Delta trailing stop",
          position.entry_order_id,
          position.stop_order_id,
          currentPrice,
          currentPosition.desired_stop_price,
          stopUpdate.stopPrice
        );
      }

      let upstream;
      try {
        upstream = await fetch(
          configuredEndpoint(this.env, "DELTA_ORDER_API_URL", "https:"),
          {
            method: "PUT",
            headers: {
              accept: "application/json",
              "content-type": "application/json",
              "x-api-key": apiKey
            },
            body: JSON.stringify(createProtectiveStopUpdatePayload(updatePosition))
          }
        );
      } catch (requestError) {
        recordFailure(requestError instanceof Error
          ? requestError.message
          : "Gateway request failed");
        return;
      }

      let responseText;
      try {
        responseText = await upstream.text();
      } catch (readError) {
        recordFailure(readError instanceof Error
          ? readError.message
          : "Could not read gateway response");
        return;
      }
      let responseBody;
      try {
        responseBody = JSON.parse(responseText);
      } catch {
        recordFailure("Stop-loss modification gateway returned invalid JSON");
        return;
      }
      if (
        !upstream.ok ||
        responseBody?.success !== true ||
        Number(responseBody?.result?.id) !== Number(updatePosition.stop_order_id) ||
        (responseBody?.source_order_id !== undefined &&
          Number(responseBody.source_order_id) !== Number(position.entry_order_id))
      ) {
        recordFailure(typeof responseBody?.error === "string"
          ? responseBody.error
          : `Stop-loss modification returned HTTP ${upstream.status}`);
        return;
      }

      const latestPosition = this.exchangeProtectiveStopCache.get(orderKey);
      if (!latestPosition) return;
      const now = Date.now();
      const updatedPosition = {
        ...latestPosition,
        stop_price: updatePosition.desired_stop_price,
        next_update_at: now + 1_000,
        last_stop_error: null,
        updated_at: now
      };
      this.exchangeProtectiveStopCache.set(orderKey, updatedPosition);
      this.persistExchangeProtectiveStop(updatedPosition, now);
    } finally {
      this.exchangeStopUpdatesInFlight.delete(orderKey);
    }
  }

  persistExchangeProtectiveStop(position, now) {
    this.sql.exec(
      `UPDATE exchange_protective_stops
       SET stop_order_id = ?, stop_price = ?, desired_stop_price = ?, best_price = ?,
           stop_mode = ?, trail_type = ?, trail_started_candle = ?,
           last_trail_candle_start = ?, next_update_at = ?, last_stop_error = ?,
           updated_at = ?
       WHERE entry_order_id = ? AND status = 'active'`,
      position.stop_order_id,
      position.stop_price,
      position.desired_stop_price,
      position.best_price,
      position.stop_mode,
      position.trail_type,
      position.trail_started_candle,
      position.last_trail_candle_start,
      position.next_update_at,
      position.last_stop_error,
      now,
      position.entry_order_id
    );
    this.lastExchangeStopSnapshotAt.set(String(position.entry_order_id), now);
  }

  managePaperStop(position, ltp, now, strategy, candleStart, completedCandle) {
    const previousBestPrice = position.best_price ?? position.entry_price;
    const isLong = position.trade_side === "long";
    const bestPrice = isLong
      ? Math.max(previousBestPrice, ltp)
      : Math.min(previousBestPrice, ltp);
    const favorableMovePercent =
      (bestPrice - position.entry_price) / position.entry_price * (isLong ? 100 : -100);
    const usesCandleTrail = position.trail_type === "candle";
    const breakEvenReached = !usesCandleTrail &&
      strategy.breakEvenAtPercent !== null &&
      favorableMovePercent + 1e-9 >= strategy.breakEvenAtPercent;
    const trailingReached = favorableMovePercent + 1e-9 >= (
      usesCandleTrail
        ? strategy.candleTrailingStartAtPercent
        : strategy.trailingStartAtPercent
    );
    const candleBreakevenReached = usesCandleTrail &&
      strategy.candleBreakevenAtPercent !== undefined &&
      favorableMovePercent + 1e-9 >= strategy.candleBreakevenAtPercent;
    const previousMode = position.stop_mode;
    let stopMode = previousMode;
    let stopPrice = position.stop_price;
    let trailStartedCandle = position.trail_started_candle;
    let lastTrailCandleStart = position.last_trail_candle_start;

    if (usesCandleTrail) {
      if (stopMode === "initial" && candleBreakevenReached) {
        stopMode = "breakeven";
      }
      if (stopMode !== "candle_trailing" && trailingReached) {
        stopMode = "candle_trailing";
        trailStartedCandle = candleStart;
      } else if (position.stop_mode === "candle_trailing" && completedCandle) {
        const updatedPosition = this.applyCompletedCandleToPosition({
          ...position,
          best_price: bestPrice,
          stop_price: stopPrice,
          trail_started_candle: trailStartedCandle,
          last_trail_candle_start: lastTrailCandleStart
        }, completedCandle);
        stopPrice = updatedPosition.stop_price;
        lastTrailCandleStart = updatedPosition.last_trail_candle_start;
      }
    } else {
      if (stopMode === "initial" && breakEvenReached) {
        stopMode = "breakeven";
        stopPrice = isLong
          ? Math.max(stopPrice, position.entry_price)
          : Math.min(stopPrice, position.entry_price);
      }

      if (trailingReached) {
        stopMode = "trailing";
        const trailDistance = strategy.trailingDistancePercent / 100;
        const trailingStop = isLong
          ? bestPrice * (1 - trailDistance)
          : bestPrice * (1 + trailDistance);
        stopPrice = isLong
          ? Math.max(stopPrice, trailingStop)
          : Math.min(stopPrice, trailingStop);
      }
    }

    stopPrice = applyCandleProfitLock(
      stopPrice,
      position.entry_price,
      favorableMovePercent,
      isLong,
      strategy.candleBreakevenAtPercent,
      strategy.candleBreakevenToPercent
    );
    stopPrice = applyCandleProfitLock(
      stopPrice,
      position.entry_price,
      favorableMovePercent,
      isLong,
      strategy.candleProfitLockAtPercent,
      strategy.candleProfitLockToPercent
    );

    const bestChanged = bestPrice !== position.best_price;
    const stopChanged = stopPrice !== position.stop_price;
    const modeChanged = stopMode !== previousMode;
    const trailStateChanged =
      trailStartedCandle !== position.trail_started_candle ||
      lastTrailCandleStart !== position.last_trail_candle_start;
    if (!bestChanged && !stopChanged && !modeChanged && !trailStateChanged) return position;

    const managedPosition = {
      ...position,
      best_price: bestPrice,
      stop_price: stopPrice,
      stop_mode: stopMode,
      trail_started_candle: trailStartedCandle,
      last_trail_candle_start: lastTrailCandleStart
    };
    if (modeChanged) {
      this.state.storage.transactionSync(() => {
        this.persistPositionSnapshot(managedPosition, now);
        if (
          usesCandleTrail &&
          previousMode === "initial" &&
          candleBreakevenReached
        ) {
          this.recordPaperEvent("breakeven_activated", position.level_key, position.id, {
            stopPrice: position.entry_price,
            bestPrice
          }, now);
        }
        if (
          usesCandleTrail &&
          stopMode === "candle_trailing" &&
          previousMode !== "candle_trailing"
        ) {
          this.recordPaperEvent("trailing_activated", position.level_key, position.id, {
            trailingStartAtPercent: strategy.candleTrailingStartAtPercent,
            trailingMode: "completed_1m_candle",
            candleStart
          }, now);
        } else if (!usesCandleTrail && previousMode === "initial" && breakEvenReached) {
          this.recordPaperEvent("breakeven_activated", position.level_key, position.id, {
            stopPrice: position.entry_price,
            bestPrice
          }, now);
        }
        if (!usesCandleTrail && previousMode !== "trailing" && trailingReached) {
          this.recordPaperEvent("trailing_activated", position.level_key, position.id, {
            stopPrice,
            bestPrice,
            trailingDistancePercent: strategy.trailingDistancePercent
          }, now);
        }
      });
      this.persistedPositionCache.set(position.id, { ...managedPosition });
      this.lastPositionSnapshotAt.set(position.id, now);
    }

    return managedPosition;
  }

  closePaperPosition(position, now) {
    const exitPrice = position.stop_price;
    const direction = position.trade_side === "long" ? 1 : -1;
    const grossPnlUsd = (exitPrice - position.entry_price) *
      position.quantity_btc * direction;
    const outcome = grossPnlUsd < 0 ? "loss" : grossPnlUsd > 0 ? "profit" : "breakeven";
    const exitReason = position.stop_mode === "trailing" ||
      position.stop_mode === "candle_trailing"
      ? "trailing_stop"
      : position.stop_mode === "breakeven"
        ? "breakeven_stop"
        : "initial_stop";
    const tradeId = `trade:${position.id}`;

    this.state.storage.transactionSync(() => {
      this.sql.exec(
        `UPDATE paper_positions
         SET status = 'closed', best_price = ?, stop_price = ?, stop_mode = ?,
             trail_started_candle = ?, last_trail_candle_start = ?,
             closed_at = ?, exit_price = ?, exit_reason = ?, realized_pnl_usd = ?
         WHERE id = ?`,
        position.best_price,
        position.stop_price,
        position.stop_mode,
        position.trail_started_candle,
        position.last_trail_candle_start,
        now,
        exitPrice,
        exitReason,
        grossPnlUsd,
        position.id
      );
      this.sql.exec(
        `UPDATE paper_orders
         SET status = 'filled', price = ?, executed_at = ?, updated_at = ?
         WHERE id = ?`,
        position.stop_price,
        now,
        now,
        `stop:${position.id}`
      );
      this.sql.exec(
        `INSERT INTO paper_trades (
          id, position_id, trade_side, remark, resolution, pivot_lookback,
          quantity_btc, contract_count, leverage, entry_price, stop_price,
          exit_price, exit_reason, gross_pnl_usd,
          outcome, opened_at, closed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        tradeId,
        position.id,
        position.trade_side,
        position.remark ||
          paperTradeRemark(position.trade_side, {
            resolution: position.resolution,
            pivotLookback: position.pivot_lookback
          }),
        position.resolution,
        position.pivot_lookback,
        position.quantity_btc,
        position.contract_count,
        position.leverage,
        position.entry_price,
        position.stop_price,
        exitPrice,
        exitReason,
        grossPnlUsd,
        outcome,
        position.opened_at,
        now
      );
      this.recordPaperEvent("stop_filled", position.level_key, position.id, {
        exitPrice,
        grossPnlUsd,
        outcome,
        exitReason
      }, now);
    });
    this.openPositionCache.delete(position.id);
    this.persistedPositionCache.delete(position.id);
    this.lastPositionSnapshotAt.delete(position.id);
  }

  recordPaperEvent(eventType, levelKey, positionId, details, now = Date.now()) {
    this.sql.exec(
      `INSERT INTO paper_events (event_type, level_key, position_id, details, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      eventType,
      levelKey,
      positionId,
      JSON.stringify(details),
      now
    );
    this.paperRevision += 1;
  }

  async refreshStopCandles(strategy) {
    const now = Date.now();
    const key = paperStrategyKey(strategy);
    this.lastStopCandleRefreshAt.set(key, now);
    const nowSeconds = Math.floor(now / 1000);
    const candleSeconds = Number.parseInt(strategy.resolution, 10) * 60;
    const currentCandleStart = Math.floor(nowSeconds / candleSeconds) * candleSeconds;
    const start = currentCandleStart - 24 * 60 * 60;
    let sourceCandles;
    try {
      sourceCandles = await fetchDeltaCandles(
        this.env,
        strategy.resolution,
        start,
        nowSeconds + 1
      );
    } catch (error) {
      console.error(
        `Delta ${strategy.resolution} candle refresh for protective stops failed`,
        error
      );
      this.recordApiError({
        endpoint: "DELTA_REST_API_URL/v2/history/candles",
        method: "GET",
        message: error instanceof Error ? error.message : "Protective-stop candle refresh failed"
      });
      return;
    }

    if (!sourceCandles) {
      console.error(`Unable to refresh Delta ${strategy.resolution} candles for protective stops`);
      this.recordApiError({
        endpoint: "DELTA_REST_API_URL/v2/history/candles",
        method: "GET",
        message: `Unable to refresh ${strategy.resolution} candles for protective stops`
      });
      return;
    }

    const candles = sourceCandles.map(candle => ({
      time: Number(candle.time),
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close)
    }));
    if (candles.some(candle =>
      !Number.isSafeInteger(candle.time) ||
      ![candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)
    )) {
      console.error(`Delta Exchange returned invalid ${strategy.resolution} candles`);
      this.recordApiError({
        endpoint: "DELTA_REST_API_URL/v2/history/candles",
        method: "GET",
        message: `Delta Exchange returned invalid ${strategy.resolution} candles`
      });
      return;
    }

    const latestCompletedCandle = candles
      .filter(candle => candle.time < currentCandleStart)
      .reduce((latest, candle) => !latest || candle.time > latest.time ? candle : latest, null);
    const currentCandle = candles.find(candle => candle.time === currentCandleStart);
    const previous = this.marketCandleCache.get(key);
    const ltp = this.latest?.ltp;
    if (!currentCandle && previous.candleStart !== currentCandleStart) return;

    const candle = currentCandle
      ? {
          open: currentCandle.open,
          high: ltp === undefined ? currentCandle.high : Math.max(currentCandle.high, ltp),
          low: ltp === undefined ? currentCandle.low : Math.min(currentCandle.low, ltp),
          close: ltp ?? currentCandle.close
        }
      : previous.candle;
    const completedCandle = latestCompletedCandle
      ? {
          time: latestCompletedCandle.time,
          high: latestCompletedCandle.high,
          low: latestCompletedCandle.low
        }
      : previous.completedCandle;

    this.marketCandleCache.set(key, {
      candleStart: currentCandleStart,
      candle,
      completedCandle
    });
    if (ltp !== undefined) {
      this.scheduleExchangeProtectiveStopUpdates(
        ltp,
        now,
        this.marketCandleCache
      );
    }
  }

  async refreshPaperLevels(strategy) {
    const now = Date.now();
    const nowSeconds = Math.floor(now / 1000);
    const candleSeconds = Number.parseInt(strategy.resolution, 10) * 60;
    const currentCandleStart = Math.floor(nowSeconds / candleSeconds) * candleSeconds;
    const start = currentCandleStart - 24 * 60 * 60;
    let sourceCandles;
    try {
      sourceCandles = await fetchDeltaCandles(
        this.env,
        strategy.resolution,
        start,
        nowSeconds + 1
      );
    } catch (error) {
      console.error(`Paper ${strategy.resolution}/${strategy.pivotLookback} swing refresh failed`, error);
      return;
    }

    if (!sourceCandles) {
      console.error(`Unable to refresh paper ${strategy.resolution}/${strategy.pivotLookback} levels`);
      return;
    }

    const candles = sourceCandles.map(candle => ({
      time: Number(candle.time),
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
      volume: Number(candle.volume)
    }));
    if (candles.some(candle =>
      !Number.isSafeInteger(candle.time) ||
      ![candle.open, candle.high, candle.low, candle.close, candle.volume]
        .every(Number.isFinite)
    )) {
      console.error(`Delta Exchange returned invalid ${strategy.resolution} paper candles`);
      return;
    }

    const completedCandles = candles.filter(candle => candle.time < currentCandleStart);
    const currentCandle = candles.find(candle => candle.time === currentCandleStart);
    const swings = findLiquiditySwings(
      completedCandles,
      strategy.pivotLookback,
      Math.max(completedCandles.length, 1)
    );
    const currentLtp = this.latest?.ltp ?? null;
    if (currentLtp === null) {
      console.error(`Cannot arm ${strategy.resolution}/${strategy.pivotLookback} levels without BTCUSD LTP`);
      return;
    }
    const latestHigh = latestUnbrokenSwing(swings.highs);
    const latestLow = latestUnbrokenSwing(swings.lows);
    const candidates = [
      ...(latestHigh && latestHigh.level > currentLtp
        ? [{ ...latestHigh, tradeSide: "long" }]
        : []),
      ...(latestLow && latestLow.level < currentLtp
        ? [{ ...latestLow, tradeSide: "short" }]
        : [])
    ].map(swing => ({
      ...swing,
      levelKey:
        `BTCUSD:${strategy.resolution}:${strategy.pivotLookback}:${swing.side}:${swing.pivotTime}`,
      orderId:
        `entry:BTCUSD:${strategy.resolution}:${strategy.pivotLookback}:${swing.side}:${swing.pivotTime}`
    }));
    const activeKeys = new Set(candidates.map(swing => swing.levelKey));
    const runtimeKey = paperStrategyKey(strategy);
    let refreshedRuntime;

    this.state.storage.transactionSync(() => {
      const pendingOrders = this.sql.exec(
        `SELECT id, level_key FROM paper_orders
         WHERE order_type = 'entry' AND status = 'pending'
           AND resolution = ? AND pivot_lookback = ?`,
        strategy.resolution,
        strategy.pivotLookback
      ).toArray();
      for (const order of pendingOrders) {
        if (activeKeys.has(order.level_key)) continue;
        this.sql.exec(
          "UPDATE paper_orders SET status = 'cancelled', updated_at = ? WHERE id = ?",
          now,
          order.id
        );
        this.recordPaperEvent("entry_cancelled", order.level_key, null, {
          reason: "Swing is no longer an active breakout level"
        }, now);
      }

      for (const swing of candidates) {
        const inserted = this.sql.exec(
          `INSERT OR IGNORE INTO paper_orders (
            id, level_key, order_type, trade_side, order_side, remark,
            resolution, pivot_lookback, price, status,
            pivot_time, zone_top, zone_bottom, quantity_btc, contract_count,
            leverage, created_at, updated_at
          ) VALUES (?, ?, 'entry', ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
          swing.orderId,
          swing.levelKey,
          swing.tradeSide,
          swing.tradeSide === "long" ? "buy" : "sell",
          paperTradeRemark(swing.tradeSide, strategy),
          strategy.resolution,
          strategy.pivotLookback,
          swing.level,
          swing.pivotTime,
          swing.zoneTop,
          swing.zoneBottom,
          PAPER_CONFIG.positionSizeBtc,
          Math.round(PAPER_CONFIG.positionSizeBtc / PAPER_CONFIG.contractSizeBtc),
          PAPER_CONFIG.leverage,
          now,
          now
        );
        const reactivated = inserted.rowsWritten === 0 && this.sql.exec(
          `UPDATE paper_orders
           SET status = 'pending', price = ?, pivot_time = ?, zone_top = ?,
               zone_bottom = ?, updated_at = ?
           WHERE id = ? AND order_type = 'entry' AND status = 'cancelled'
             AND executed_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM exchange_order_attempts
               WHERE source_order_id = paper_orders.id
             )`,
          swing.level,
          swing.pivotTime,
          swing.zoneTop,
          swing.zoneBottom,
          now,
          swing.orderId
        ).rowsWritten > 0;
        if (inserted.rowsWritten > 0 || reactivated) {
          this.recordPaperEvent("entry_armed", swing.levelKey, null, {
            side: swing.tradeSide,
            level: swing.level
          }, now);
        }
      }

      if (currentCandle) {
        const runtime = this.strategyRuntimeCache.get(runtimeKey);
        const sameCandle = runtime.candle_start === currentCandleStart;
        const candleHigh = sameCandle
          ? Math.max(runtime.candle_high, currentCandle.high)
          : currentCandle.high;
        const candleLow = sameCandle
          ? Math.min(runtime.candle_low, currentCandle.low)
          : currentCandle.low;
        this.sql.exec(
          `UPDATE paper_strategy_runtime
           SET candle_start = ?, candle_open = ?, candle_high = ?, candle_low = ?,
               candle_close = ?, last_swing_refresh_at = ?
           WHERE strategy_key = ?`,
          currentCandleStart,
          sameCandle ? runtime.candle_open : currentCandle.open,
          candleHigh,
          candleLow,
          this.latest?.ltp ?? currentCandle.close,
          now,
          runtimeKey
        );
        refreshedRuntime = {
          ...runtime,
          candle_start: currentCandleStart,
          candle_open: sameCandle ? runtime.candle_open : currentCandle.open,
          candle_high: candleHigh,
          candle_low: candleLow,
          candle_close: this.latest?.ltp ?? currentCandle.close,
          last_swing_refresh_at: now
        };
      } else {
        const runtime = this.strategyRuntimeCache.get(runtimeKey);
        this.sql.exec(
          `UPDATE paper_strategy_runtime SET last_swing_refresh_at = ?
           WHERE strategy_key = ?`,
          now,
          runtimeKey
        );
        refreshedRuntime = {
          ...runtime,
          last_swing_refresh_at: now
        };
      }
    });

    this.strategyRuntimeCache.set(runtimeKey, refreshedRuntime);
    this.persistedStrategyRuntimeCache.set(runtimeKey, { ...refreshedRuntime });
    for (const [id, order] of this.pendingEntryCache) {
      if (
        order.resolution === strategy.resolution &&
        order.pivot_lookback === strategy.pivotLookback
      ) {
        this.pendingEntryCache.delete(id);
      }
    }
    const activeOrders = this.sql.exec(
      `SELECT * FROM paper_orders
       WHERE order_type = 'entry' AND status = 'pending'
         AND resolution = ? AND pivot_lookback = ?`,
      strategy.resolution,
      strategy.pivotLookback
    ).toArray();
    for (const order of activeOrders) {
      this.pendingEntryCache.set(order.id, order);
    }
    this.applyCompletedCandleTrail(strategy, completedCandles, now);
    this.broadcastPaperState();
  }

  getPaperState() {
    const ltp = this.latest?.ltp ?? null;
    const pendingOrders = this.sql.exec(
      `SELECT * FROM paper_orders
       WHERE order_type = 'entry' AND status = 'pending'
       ORDER BY created_at DESC LIMIT 100`
    ).toArray();
    const openPositions = [...this.openPositionCache.values()]
      .sort((left, right) => right.opened_at - left.opened_at)
      .map(position => ({
        ...position,
        unrealized_pnl_usd: ltp === null
          ? null
          : (ltp - position.entry_price) * position.quantity_btc *
            (position.trade_side === "long" ? 1 : -1)
      }));
    const recentTrades = this.sql.exec(
      "SELECT * FROM paper_trades ORDER BY closed_at DESC LIMIT 100"
    ).toArray();
    const realized = this.sql.exec(
      "SELECT COALESCE(SUM(gross_pnl_usd), 0) AS total FROM paper_trades"
    ).toArray()[0];
    const recentOrders = this.sql.exec(
      "SELECT * FROM paper_orders ORDER BY created_at DESC LIMIT 100"
    ).toArray();
    const recentEvents = this.sql.exec(
      "SELECT * FROM paper_events ORDER BY created_at DESC LIMIT 50"
    ).toArray();
    const realizedPnlUsd = realized.total;
    const unrealizedPnlUsd = openPositions.reduce(
      (total, position) => total + (position.unrealized_pnl_usd ?? 0),
      0
    );
    const marginUsedUsd = openPositions.reduce((total, position) => total + position.margin_usd, 0);

    return {
      mode: "PAPER ONLY",
      enabled: this.engineEnabled,
      feed: !this.engineEnabled
        ? "off"
        : this.socket?.readyState === WebSocket.OPEN ? "connected" : "connecting",
      symbol: "BTCUSD",
      ltp,
      strategy: {
        ...PAPER_CONFIG,
        contractCount: Math.round(
          PAPER_CONFIG.positionSizeBtc / PAPER_CONFIG.contractSizeBtc
        ),
        entryRules: "Long above swing highs; short below swing lows",
        fill: "At swing level",
        setups: PAPER_STRATEGIES.map(strategy => ({
          resolution: strategy.resolution,
          pivotLookback: strategy.pivotLookback,
          remarkPattern:
            `side_${Number.parseInt(strategy.resolution, 10)}_${strategy.pivotLookback}`,
          refreshIntervalSeconds: strategy.refreshIntervalMs / 1000,
          breakEvenAtPercent: strategy.breakEvenAtPercent,
          trailingStartAtPercent:
            strategy.candleTrailingStartAtPercent ?? strategy.trailingStartAtPercent,
          trailingDistancePercent: strategy.candleTrailingStartAtPercent === undefined
            ? strategy.trailingDistancePercent
            : null,
          candleTrailingStartAtPercent: strategy.candleTrailingStartAtPercent ?? null,
          maxInitialStopLossPercent: strategy.maxInitialStopLossPercent ?? null
        })),
        target: "No fixed target; close the full position when the stop is hit",
        sizePerSignal: "0.118 BTC for each setup signal; positions may overlap",
        reentry: "Once per swing level",
        feesAndFundingIncluded: false
      },
      summary: {
        pendingOrders: pendingOrders.length,
        openPositions: openPositions.length,
        realizedPnlUsd,
        unrealizedPnlUsd,
        marginUsedUsd
      },
      pendingOrders,
      openPositions,
      recentTrades,
      recentOrders,
      recentEvents
    };
  }

  async alarm() {
    this.alarmScheduled = false;
    await this.ensureConnected();
  }

  broadcastLatest() {
    for (const send of this.clients) {
      try {
        send(`data: ${JSON.stringify(this.latest)}\n\n`);
      } catch {
        this.clients.delete(send);
      }
    }
  }

  paperStateSnapshot() {
    const ltp = this.latest?.ltp ?? null;
    const openPositions = [...this.openPositionCache.values()]
      .sort((left, right) => right.opened_at - left.opened_at)
      .map(position => ({
        ...position,
        unrealized_pnl_usd: ltp === null
          ? null
          : (ltp - position.entry_price) * position.quantity_btc *
            (position.trade_side === "long" ? 1 : -1)
      }));
    return {
      type: "paper-state",
      revision: this.paperRevision,
      enabled: this.engineEnabled,
      ltp,
      feed: !this.engineEnabled
        ? "off"
        : this.socket?.readyState === WebSocket.OPEN ? "connected" : "connecting",
      pendingOrders: [...this.pendingEntryCache.values()],
      openPositions
    };
  }

  broadcastPaperState() {
    if (this.paperClients.size === 0) return;
    const message = `data: ${JSON.stringify(this.paperStateSnapshot())}\n\n`;
    for (const send of this.paperClients) {
      send(message);
    }
  }

  async closeSseClients(clients, finalMessage) {
    await Promise.all([...clients].map(async send => {
      await send(finalMessage);
      await send.close();
    }));
  }

  async createSseResponse(
    request,
    clients = this.clients,
    initialData = this.latest ?? { symbol: "BTCUSD", status: "connecting" }
  ) {
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    let closed = false;

    const close = async () => {
      if (closed) return;
      closed = true;
      clients.delete(send);
      try {
        await writer.close();
      } catch {
        return;
      }
    };
    const send = async text => {
      if (closed) return;
      try {
        await writer.write(encoder.encode(text));
      } catch {
        await close();
      }
    };
    send.close = close;

    const initialMessage = `retry: 3000\n\ndata: ${JSON.stringify(initialData)}\n\n`;
    clients.add(send);
    send(initialMessage);
    this.ensureConnected().catch(error => console.error("BTCUSD feed startup failed", error));

    request.signal?.addEventListener("abort", () => {
      close();
    });

    return new Response(readable, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        "connection": "keep-alive",
        "x-content-type-options": "nosniff"
      }
    });
  }

  startKeepAlive() {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    this.keepAliveTimer = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        try {
          this.socket.send(JSON.stringify({ type: "ping" }));
        } catch (error) {
          console.error("Delta WebSocket keep-alive failed", error);
          this.recordApiError({
            endpoint: "DELTA_PUBLIC_WS_URL",
            method: "WEBSOCKET",
            message: error instanceof Error ? error.message : "WebSocket keep-alive failed"
          });
          this.scheduleReconnect();
        }
      }
    }, 30_000);
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    this.keepAliveTimer = null;
    const socket = this.socket;
    this.socket = null;
    if (
      socket &&
      (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
    ) {
      socket.close();
    }
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      await this.connectWebSocket();
    }, 3_000);
  }
}
