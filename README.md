# BTC Liquidity Breakout Backtest

A Cloudflare Worker dashboard that loads historical BTCUSD candles from Delta Exchange India and backtests confirmed 5- or 15-minute liquidity swings against 1-minute candles. Swing interval defaults to 15 minutes; pivot length is configurable from 1 to 50, defaulting to 14.

## Run locally

```sh
npm install
npm test
npm run dev
```

Open the Wrangler URL to use the backtest dashboard. Choose a UTC date range of up to 365 days, swing interval, pivot length, and strategy from the dropdown, then select **Run backtest**. The Worker fetches BTCUSD candles from Delta Exchange, using the preceding 24 hours and pivot-confirmation candles as context. Longer ranges require substantially more historical candle requests and may take longer or be subject to the Worker account’s request limits.
Trade entry times display in the browser’s local timezone; the selected date range remains UTC.
Use **Liquidity sweep reversal setup** on the dashboard or open `/sweep-reversal` to run the separate reversal backtest.
Use **Break-of-structure retest setup** or open `/bos-retest` to test the SMC continuation setup.

## Strategy rules

The dashboard simulates long and short strategies named `long_{interval}m{pivot}_1m_clow` and `short_{interval}m{pivot}_1m_clow`, where `{interval}` is 5 or 15 minutes and `{pivot}` is the selected pivot length. It also includes `long_15m14_15m_clow_1to5` and `short_15m14_15m_clow_1to5`:

- A swing becomes eligible after the selected number of following interval candles confirm the pivot.
- Only the latest confirmed swing high and latest confirmed swing low remain valid. A newly confirmed swing invalidates the previous swing on that same side, even if the previous level was never broken.
- A long enters at the first 1-minute crossing of a confirmed swing high; a short enters at the first crossing of a confirmed swing low. Gaps fill at the breakout candle open.
- The breakout 1-minute candle low is the long stop; its high is the short stop.
- The trade table shows initial stop distance as a negative percentage of entry fill, before exit slippage and fees.
- Target % shows the target distance from entry fill, before fees.
- Take profit is 0.40% from entry. If neither target nor stop is hit, the trade remains open at the end of the selected history.
- Every buy fill is 4 price points worse and every sell fill is 4 price points worse. Take profit remains exactly 0.40% from the slipped entry; its market trigger is adjusted for exit slippage.
- The breakout candle’s stop extreme is not treated as a post-entry stop hit because OHLC data cannot show whether it occurred before or after entry. If a later candle touches both stop and target, the stop is counted first.
- The **Show 1R breakeven variant** checkbox switches results to a second simulation where the stop moves to the entry fill after price reaches 1× initial risk. The +0.40% target is unchanged. The stop activates on the next candle because OHLC data cannot establish the order of threshold and stop touches in the same candle.
- The breakeven stop is set at the entry fill; exit slippage and the buy-side fee may still make its net P&L slightly negative.
- The additional fixed 15m/14 setup enters at the first 1-minute crossing of its confirmed 15-minute swing level. Its initial stop is the breakout 15-minute candle low (long) or high (short); after that candle closes, stop and 5R target are checked on each 1-minute candle. This avoids lookahead from the unfinished 15-minute candle. The breakeven checkbox applies to this setup as well.

The quantity input defaults to **0.118 BTC** and can be changed without reloading candles. Net USD profit is calculated from the slipped entry/exit prices and subtracts a **0.05% fee on buy fills only**. Open trades show estimated unrealized P&L at the final candle, including any fee on a hypothetical buy-to-close. Funding and position sizing are excluded; the sum of trade returns is not compounded. Maximum favorable percentage continues tracking after the target until the original stop is touched (or the selected history ends), so target trades can show more than 0.40%.

## Sweep reversal strategy

The separate `/sweep-reversal` page tests a 15-minute pivot-14 liquidity-sweep reversal. A short signal requires the 15-minute candle to wick above the latest confirmed swing high and close back below it; a long signal mirrors this at the latest confirmed swing low. Only the newest confirmed level on each side remains valid.

The position enters at the open of the first 1-minute candle after the sweep candle closes. The stop is the sweep candle high for shorts or low for longs, and the target is 2× the initial risk from the slipped entry. Stop and target are checked on subsequent 1-minute candles, with stop-first handling when both levels are touched in one candle. The optional 1R breakeven checkbox compares otherwise identical baseline and breakeven simulations. Slippage, buy-side fees, quantity, open-trade marking, and the 365-day limit follow the same conventions as the breakout dashboard. Funding and capital sizing are excluded.

## BOS-and-retest continuation strategy

The separate `/bos-retest` page tests a 5-minute pivot-14 break of structure (BOS) followed by a retest. A long BOS is a 5m close above the latest confirmed swing high; a short BOS is a close below the latest confirmed swing low. The optional volume filter requires the BOS candle's volume to be at least 1.5 times the average volume of the preceding 20 completed 5m candles; it is enabled by default and can be switched off to compare the unfiltered baseline. The trade table reports each BOS candle's relative volume. The setup waits up to 20 subsequent 5m candles for a retest that touches the broken level and closes back on the breakout side. It is cancelled if a 5m candle closes back through the level.

After the 5m retest closes, the next 5m candle must also close on the breakout side without touching the retest stop. Entry is at the first 1m candle open after that 5m confirmation closes. The initial stop is beyond the retest 5m candle wick. There is no fixed take-profit: after +1R, the stop moves to breakeven when enabled, then trails newly confirmed 5m swing lows for longs or swing highs for shorts. The trailing stop can only tighten, allowing the trade to run while protecting against a reversal; it can still give back open profit. The breakeven checkbox compares runs with and without the +1R move. It uses the same slippage, buy-side fee, quantity, open-trade marking, and 365-day range conventions as the other backtests. This is a hypothesis for historical testing, not a claim that the strategy is profitable.

## Indicator attribution

The supplied Liquidity Swings indicator is adapted from LuxAlgo and is licensed for noncommercial use under CC BY-NC-SA 4.0. Preserve its attribution and license when redistributing.

## Build and deploy

```sh
npm run build
npm run deploy
```
