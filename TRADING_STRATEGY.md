# BTCUSD Liquidity Breakout Backtest

The dashboard evaluates long and short paper strategies using BTCUSD candle history from Delta Exchange. Swing interval is selectable between 5 and 15 minutes (default 15); pivot length is user-selectable from 1 to 50 (default 14). Strategy names include both selected values (`long_{interval}m{pivot}_1m_clow` and `short_{interval}m{pivot}_1m_clow`).

| Default strategy | Swing timeframe | Default pivot lookback | Entry timeframe | Initial stop | Take profit |
| --- | --- | --- | --- | --- | --- |
| `long_15m14_1m_clow` | 15 minutes | 14 candles | 1 minute | Breakout candle low | +0.40% |
| `short_15m14_1m_clow` | 15 minutes | 14 candles | 1 minute | Breakout candle high | +0.40% |
| `long_15m14_15m_clow_1to5` | 15 minutes | 14 candles | 1 minute crossing | Breakout 15m candle low | 5× initial risk |
| `short_15m14_15m_clow_1to5` | 15 minutes | 14 candles | 1 minute crossing | Breakout 15m candle high | 5× initial risk |

The separate `/sweep-reversal` page tests `long_15m14_sweep_1m_1to2` and `short_15m14_sweep_1m_1to2`:

| Strategy | Signal | Entry | Initial stop | Take profit |
| --- | --- | --- | --- | --- |
| `long_15m14_sweep_1m_1to2` | 15m wick below latest confirmed swing low, then close above | Open of first 1m candle after sweep closes | Sweep 15m candle low | 2× initial risk |
| `short_15m14_sweep_1m_1to2` | 15m wick above latest confirmed swing high, then close below | Open of first 1m candle after sweep closes | Sweep 15m candle high | 2× initial risk |

The `/bos-retest` page tests `long_5m14_bos_retest_1m_trailing` and `short_5m14_bos_retest_1m_trailing`:

| Strategy | BOS | Retest and confirmation | Initial stop | Exit model |
| --- | --- | --- | --- | --- |
| `long_5m14_bos_retest_1m_trailing` | 5m close above latest confirmed swing high | Within 20 following 5m candles, touch the level and close above; next 5m candle confirms above | Retest 5m candle low | No fixed target; trail newly confirmed 5m swing lows after +1R |
| `short_5m14_bos_retest_1m_trailing` | 5m close below latest confirmed swing low | Within 20 following 5m candles, touch the level and close below; next 5m candle confirms below | Retest 5m candle high | No fixed target; trail newly confirmed 5m swing highs after +1R |

## Signal timing

A swing level is available only after the selected number of candles to its right have closed. The backtest enters on the first 1-minute candle that crosses an eligible level after confirmation:

- Long: the previous 1-minute close is at or below a swing high and the current candle reaches or exceeds it.
- Short: the previous 1-minute close is at or above a swing low and the current candle reaches or falls below it.
- If the breakout candle opens beyond the level, the simulated fill is at its open; otherwise it is at the swing level.
- Each swing level can trigger at most one trade. A signal is skipped if its breakout candle extreme does not produce a stop on the protective side of entry.

The indicator and strategy use swing levels from the selected interval plus 24 hours of prior candles for context. Pivot confirmation timing uses the selected interval (5 or 15 minutes); entry detection remains on 1-minute candles.
Only the most recently confirmed swing high and most recently confirmed swing low are valid. A newer confirmed high invalidates the previous high; a newer confirmed low invalidates the previous low.

The additional fixed 15m/14 1:5 strategy enters at the first 1-minute crossing of a confirmed 15-minute swing level. The stop uses the low (long) or high (short) of the 15-minute candle containing the breakout, and the target is five times the entry-to-stop distance from entry. Since the breakout candle's final extreme is unknown until it closes, both stop and target become active at the next 15-minute boundary. From then on, stop and target touches are checked against every 1-minute candle; price action earlier in the breakout candle is not used to trigger either exit.

## Exits and OHLC assumptions

Every buy fill is adjusted up by 4 price points and every sell fill down by 4 price points. This applies to entries, stop exits, target exits, and end-of-range marks. Take profit remains exactly 0.40% from the slipped entry fill; its market trigger is shifted by 4 points to account for exit slippage. The stop trigger is the low of the long breakout candle or high of the short breakout candle. On later candles, the first observed stop or target closes the trade. If both are touched in the same candle, the stop is assumed to occur first. If neither is touched before the requested history ends, the trade is reported open and marked to the final candle close.

The stop check is not applied on the breakout candle: OHLC data cannot determine whether that candle’s low/high occurred before or after the breakout entry. The 0.40% target can be recorded on the breakout candle if its favorable extreme reaches the target.
The table’s initial SL percentage is the absolute distance from entry fill to the initial stop, expressed as a negative percentage of entry. It does not include exit slippage or fees.
Target percentage is the target distance from entry fill, before fees.

The optional 1R breakeven variant moves the stop to the slipped entry fill after price reaches a favorable distance equal to the initial entry-to-stop risk. For the selected-interval setup it keeps the +0.40% target; for the fixed 15m/14 setup it keeps the 5R target. The adjusted stop becomes active from the following candle; if the 1R level is reached on a candle that also hits the target, the target exit is used. Because stop fills still include adverse slippage and buy fills include the fee, a breakeven stop can produce a small net loss. The trade table shows both the initial stop and active stop.

The dashboard defaults to 0.118 BTC, with editable quantity. Net USD profit uses the slipped entry/exit fills and deducts a 0.05% fee on buy fills only. For open shorts, estimated unrealized profit includes the fee on a hypothetical buy-to-close. Open positions show estimated unrealized net profit at the last candle. Funding and capital sizing are excluded; the sum of trade returns is non-compounded and does not model overlapping capital.
The trade table’s maximum favorable percentage uses the best slippage-adjusted exit price observed from entry until the original stop is touched, including after a target has closed the simulated position. If a candle touches the stop, its favorable extreme is excluded under the stop-first assumption. If the stop is never touched in the selected history, it is tracked through the last candle.

## Sweep reversal exits

The sweep reversal page uses the most recently confirmed 15m pivot-14 level on each side. Each active level can trigger one reversal. Entry occurs only after the sweep candle closes, at the open of the first following 1m candle; the sweep candle itself cannot trigger an exit. Stop and 2R target touches are then checked with 1m OHLC, counting the stop first if both are reached in one candle.

The optional 1R breakeven simulation moves the stop to entry after price reaches +1R and activates that stop on the following 1m candle. Trades use the same 4-point adverse slippage and 0.05% fee on buy fills as the breakout backtest; quantity and date range are configurable, with the same 365-day cap. The page is available at `/sweep-reversal`.

## BOS-and-retest exits

The BOS-and-retest strategy only considers a close through the latest confirmed 5m pivot-14 swing level. Its optional volume filter requires the BOS candle volume to be at least 1.5 times the average volume of the preceding 20 completed 5m candles. This filter is enabled by default on `/bos-retest`; switching it off shows the unfiltered baseline, and trade rows report relative BOS volume. It waits up to 20 subsequent 5m candles for price to touch the level and close back on the breakout side. A close back through the level cancels the setup. The next 5m candle after the retest must also close on the breakout side without touching the retest stop. Entry is at the first 1m open after that 5m confirmation closes. The 5m retest candle low (long) or high (short) sets the initial stop.

There is no fixed take-profit. After price reaches +1R, the optional breakeven variant moves the stop to entry from the next 1m candle. Once +1R has been reached, each newly confirmed 5m swing low for a long or swing high for a short can tighten the stop; the stop never loosens. These stop levels are only available after their pivot-confirmation candles close. The trade stays open until a stop is touched or the selected history ends, allowing a dynamic runner but also exposing open profit to giveback. The dedicated page is `/bos-retest`. This simulated setup is an experiment and does not imply profitability.
