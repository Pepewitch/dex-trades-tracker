import { pgTable, text, doublePrecision, integer, bigint, primaryKey } from "drizzle-orm/pg-core";

/**
 * OHLCV candles table — aggregated from raw trades by the backend candle-builder.
 * Uses a composite primary key of (pair, interval, open_time) so upserts
 * naturally update the current candle as new trades arrive.
 */
export const candles = pgTable(
  "candles",
  {
    /** Trading pair identifier (token address or "tokenA/tokenB") */
    pair: text("pair").notNull(),
    /** Candle interval: "1m", "5m", "15m", "1h", "4h", "1d" */
    interval: text("interval").notNull(),
    /** Candle open time as unix timestamp in seconds */
    openTime: bigint("open_time", { mode: "number" }).notNull(),
    /** Opening price of the interval */
    open: doublePrecision("open").notNull(),
    /** Highest price in the interval */
    high: doublePrecision("high").notNull(),
    /** Lowest price in the interval */
    low: doublePrecision("low").notNull(),
    /** Closing price (updated on each new trade) */
    close: doublePrecision("close").notNull(),
    /** Total volume traded in the interval */
    volume: doublePrecision("volume").notNull().default(0),
    /** Number of trades in the interval */
    tradeCount: integer("trade_count").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.pair, table.interval, table.openTime] }),
  ],
);
