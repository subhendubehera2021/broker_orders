# BTCUSD Paper-Trading Strategy

This document describes the active BTCUSD paper-trading rules implemented by the Worker. Paper positions are simulated. When the paper engine is enabled and demo order credentials are configured, active entry levels can also be submitted to the demo exchange; exchange fills and exits are not reconciled with the simulated positions.

## Active setups

| Setup | Candle interval | Pivot lookback | Level refresh | Initial stop | Break-even | Trailing stop |
| --- | --- | --- | --- | --- | --- |
| 15m/14 | 15 minutes | 14 | Every 15 minutes | Trigger candle low (long) / high (short) | Move stop to entry after +0.50% favorable movement | Starts at +0.90%; trails the best price by 0.50% |
| 1m/14 | 1 minute | 14 | Every minute | Entry candle low/high, capped at 0.20% adverse from entry | At +0.15%, long stop to entry +0.05%; short stop to entry -0.05% | Activates at +0.40%; follows completed 1-minute candle lows/highs |

## Swing levels and entries

The engine analyzes up to the latest 24 hours of completed candles for each setup. It selects the latest unbroken swing high above the current BTCUSD price as a pending long breakout entry, and the latest unbroken swing low below the current price as a pending short breakout entry.

There is at most one pending long and one pending short entry per setup. When a refreshed swing is no longer the active unbroken level, its pending order is canceled. A swing level can be used only once; a filled level is not re-armed after its position closes.

Entries fill at the swing level when a live trade-price update crosses it:

- **Long:** price crosses upward through the swing high.
- **Short:** price crosses downward through the swing low.

For 15m/14 entries, the initial protective stop is based on the trigger candle at the time of the fill: its low for a long or its high for a short. If that candle extreme is not on the protective side of the entry, the entry is rejected. For new 1m/14 entries, use the low of the 1-minute entry candle for a long or its high for a short, but cap the maximum adverse distance at 0.20% of entry. For a long, the stop is the higher of the candle low and entry × 0.998; for a short, it is the lower of the candle high and entry × 1.002. If the candle extreme is not on the protective side of entry, use the 0.20% cap.

## Position management and exits

The engine manages each open position independently using live BTCUSD trade updates. It tracks the most favorable price reached since entry and never loosens a stop.

- **15m/14:** At +0.50% favorable movement, the stop moves to the entry price. At +0.90%, trailing begins, maintaining a 0.50% distance from the best price.
- **1m/14 positions:** The initial stop uses the entry candle's low/high, capped at 0.20% adverse movement from entry. At +0.15% best favorable movement, the stop moves to entry +0.05% for longs or entry -0.05% for shorts. The 0.05% offset is intended to account for the entry fee; actual fees are not calculated in displayed P&L.
- **1m/14 positions:** Once favorable movement reaches +0.40%, candle trailing activates. After each completed 1-minute candle at or after activation, a long stop may move up to that candle's low; a short stop may move down to that candle's high. The stop only tightens: a lower long-candle low or a higher short-candle high leaves the existing stop unchanged.
- **Existing 1m/14 positions** are managed using these thresholds too. Legacy 1m/7 positions retain their prior trailing behavior until they close.
- **Exit:** A long closes when price reaches or falls below its stop; a short closes when price reaches or rises above its stop. The full position closes at the stop price. There is no fixed profit target.

Both setups may have positions open at the same time.

## Simulated size and P&L

Each signal uses **0.118 BTC**, equivalent to **118 contracts** at 0.001 BTC per contract, with **200× simulated leverage**. Estimated margin is calculated as entry price × position size ÷ leverage. Displayed gross P&L does not include fees, funding, or slippage.

## Runtime and persistence notes

The paper engine runs server-side in the Durable Object. Live LTP and the in-progress candle/position state are processed in memory; order fills, exits, and engine events are saved to SQLite. Candle snapshots are flushed periodically, and changed best-price/stop snapshots are persisted periodically rather than on every tick. If the Durable Object restarts, recent in-memory candle changes and up to 60 seconds of best-price/trailing-stop changes may be lost.

After the strategy changed from 1m/7 to 1m/14, pending 1m/7 entries were canceled. Any already-open 1m/7 positions continue to be managed using their existing stop rules until they close.
