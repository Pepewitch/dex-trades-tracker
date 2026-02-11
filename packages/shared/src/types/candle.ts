/**
 * OHLCV candlestick data for charting.
 * Candles are aggregated from raw trades by the backend candle-builder.
 */
export interface OHLCVCandle {
  /** Trading pair identifier (e.g. token address or "tokenA/tokenB") */
  pair: string;
  /** Candle interval: "1m", "5m", "15m", "1h", "4h", "1d" */
  interval: CandleInterval;
  /** Candle open time as unix timestamp in seconds (required by lightweight-charts) */
  time: number;
  /** Opening price */
  open: number;
  /** Highest price in the interval */
  high: number;
  /** Lowest price in the interval */
  low: number;
  /** Closing price */
  close: number;
  /** Total volume traded in the interval */
  volume: number;
  /** Number of trades in the interval */
  tradeCount: number;
}

/** Supported candle intervals */
export type CandleInterval = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

/** Map of interval to duration in milliseconds */
export const CANDLE_INTERVALS: Record<CandleInterval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};
