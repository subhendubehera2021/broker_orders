# BTCUSD Protective-Stop Rules

The Worker can submit scheduled swing entries and manages protective stops for eligible filled BTCUSD production orders received through the private-order-event relay. Only orders with `client_order_id` prefixes `1m14_` or `15m14_` receive an initial stop.

## Initial stops

The initial stop uses the filled order's average entry price and the candle containing its entry timestamp. Stops are kept at least 0.05% away from entry:

- **15m/14:** Use the entry candle's low for a long or high for a short.
- **1m/14:** Use the entry candle's low/high, capped at 0.10% adverse distance from entry. If the candle extreme is not on the protective side of entry, use the 0.10% cap.
- **Entry candle unavailable:** Use a fallback stop exactly 0.05% adverse from the average fill price (entry × 0.9995 for a long, entry × 1.0005 for a short).

## Trailing stops

The Durable Object tracks BTCUSD trade updates and completed 1-minute/15-minute candles. Each active exchange protective stop is managed independently, using the best favorable price since entry. A stop only tightens; it never loosens.

- **15m/14:** At +0.50% favorable movement, move the stop to entry. At +0.90%, trail 0.50% behind the best price.
- **1m/14:** At +0.15% favorable movement, lock +0.05% from entry to account for the specified 0.05% charge (entry +0.05% for longs, entry -0.05% for shorts). At +0.40%, activate candle trailing and use each completed 1-minute candle's low for a long or high for a short. At +1.00%, lock +0.85% from entry and continue trailing candle lows/highs without loosening.

Trailing updates use `PUT /api/delta-prod/orders` with the stop order ID, product ID 27, `stop_price`, `limit_price`, and size in the request body. The limit is offset 10 points in the order-side direction: above the trigger for buy stops and below for sell stops. Updates are sent no more than once per second per position and only when the desired stop tightens the active stop. If the desired stop has already been crossed, the Worker may rebase it 0.02% beyond the current BTCUSD price only if the resulting stop still tightens the active stop. This fallback does not guarantee an immediate market exit.

Initial stops are placed as new `POST /api/delta-prod/orders` stop-limit orders. A long position gets a sell stop; a short position gets a buy stop. The order uses the filled size, a 10-point limit-price offset, `reduce_only: true`, and an `sl_<entry-order-id>` client ID. Filled stop events are matched by the created stop order ID.

## Runtime and persistence

The live market feed and candle refreshes run independently of simulated trading. Active protective-stop state is persisted in the Durable Object's SQLite database. The Worker does not reconcile exchange fills into simulated positions or close positions through a market order.
