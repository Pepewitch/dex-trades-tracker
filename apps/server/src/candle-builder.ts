/**
 * Candle Builder — Aggregates raw trades into OHLCV candlestick data
 *
 * This module processes incoming UnifiedTrade events and maintains in-memory
 * OHLCV candles for each trading pair and interval. When a new trade arrives:
 *
 * 1. It determines whether the trade qualifies for candle building (only "buy"
 *    trades where tokenIn is a stablecoin or native token are used, since they
 *    give us a clear price denominated in a base asset).
 *
 * 2. It calculates the price as: amountIn / amountOut, adjusted for decimal
 *    differences between the two tokens. This represents "how much base asset
 *    per unit of the purchased token."
 *
 * 3. It maps the trade's timestamp to the correct time bucket for the candle
 *    interval (e.g., floor to the nearest minute for 1m candles).
 *
 * 4. It updates the in-memory candle's OHLCV values:
 *    - If this is the first trade in a new bucket, a fresh candle is created.
 *    - If the candle already exists, high/low/close/volume/tradeCount update.
 *
 * 5. The updated candle is returned so it can be broadcast via SSE.
 *
 * Architecture note: Currently only builds 1m candles in memory. Higher
 * timeframe candles (5m, 15m, 1h, etc.) can be computed from 1m candles
 * either on-the-fly or via periodic aggregation in Postgres.
 */

import type {
  UnifiedTrade,
  OHLCVCandle,
  CandleInterval,
} from "@trade-monitor/shared";
import { CANDLE_INTERVALS, computeUsdPrice } from "@trade-monitor/shared";
import type { Database } from "@trade-monitor/db";
import { candles } from "@trade-monitor/db";
import { sql } from "drizzle-orm";

/** Default interval to build candles for */
const DEFAULT_INTERVAL: CandleInterval = "1m";

/** Maximum number of candle entries to keep in memory */
const MAX_CANDLES = 10_000;

/** Candles older than this are eligible for eviction */
const STALE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export class CandleBuilder {
  /**
   * In-memory store of current (open) candles.
   * Key format: "pair:interval" (e.g. "0xabc123:1m")
   * Value: The current OHLCV candle being built for that pair/interval.
   */
  private currentCandles = new Map<string, OHLCVCandle>();

  /**
   * Tracked native token USD prices derived from stablecoin↔native trades.
   * Key: chain identifier (e.g. "base", "solana")
   * Value: Latest USD price of the native token on that chain
   */
  private nativePrices = new Map<string, number>();

  /**
   * Get the current USD price of the native token for a given chain.
   * Returns undefined if no stablecoin↔native trade has been observed yet.
   */
  getNativeUsdPrice(chain: string): number | undefined {
    return this.nativePrices.get(chain);
  }

  /**
   * Process a new trade and update (or create) the corresponding candle.
   *
   * Handles three cases:
   * - Stablecoin ↔ native: updates native/USD price, builds candle for native token
   * - Stablecoin → token: price is already in USD (no change from before)
   * - Native → token: multiplies through native/USD price for USD-denominated price
   *
   * @param trade - The incoming UnifiedTrade to process
   * @returns The updated OHLCVCandle if the trade was processed, or null if skipped
   */
  processTrade(trade: UnifiedTrade): OHLCVCandle | null {
    // Convert internal native prices Map to Record for shared function
    const nativePricesRecord: Record<string, number> = {};
    for (const [k, v] of this.nativePrices) {
      nativePricesRecord[k] = v;
    }

    const outcome = computeUsdPrice(trade, nativePricesRecord);

    if (outcome.status !== "ok") {
      if (process.env.DEBUG) {
        console.debug(`[candle-builder] skipped trade ${trade.id}: ${outcome.reason}`);
      }
      return null;
    }

    // Update native price if this trade established one
    if (outcome.nativeUsdPrice !== undefined) {
      this.nativePrices.set(trade.chain, outcome.nativeUsdPrice);
    }

    const { tokenAddress: pair, priceUsd: price, volumeUsd: volume } = outcome.data;

    const interval = DEFAULT_INTERVAL;
    const intervalMs = CANDLE_INTERVALS[interval];
    const bucketTimeSec = Math.floor(trade.timestamp / intervalMs) * (intervalMs / 1000);

    const key = `${pair}:${interval}`;
    const existing = this.currentCandles.get(key);

    if (existing && existing.time === bucketTimeSec) {
      existing.high = Math.max(existing.high, price);
      existing.low = Math.min(existing.low, price);
      existing.close = price;
      existing.volume += volume;
      existing.tradeCount += 1;
      return { ...existing };
    }

    const candle: OHLCVCandle = {
      pair,
      interval,
      time: bucketTimeSec,
      open: price,
      high: price,
      low: price,
      close: price,
      volume,
      tradeCount: 1,
    };

    this.currentCandles.set(key, candle);
    this.evictIfNeeded();
    return { ...candle };
  }

  /**
   * Evict stale or excess candle entries to bound memory usage.
   * First removes entries older than STALE_TTL_MS, then if still over
   * MAX_CANDLES, removes the oldest 20% by insertion order.
   */
  private evictIfNeeded(): void {
    if (this.currentCandles.size <= MAX_CANDLES) return;

    // First pass: evict stale entries
    const nowSec = Math.floor(Date.now() / 1000);
    const staleCutoffSec = nowSec - STALE_TTL_MS / 1000;
    for (const [k, c] of this.currentCandles) {
      if (c.time < staleCutoffSec) {
        this.currentCandles.delete(k);
      }
    }

    // Second pass: if still over limit, evict oldest 20% by insertion order
    if (this.currentCandles.size > MAX_CANDLES) {
      const evictCount = Math.floor(this.currentCandles.size * 0.2);
      let count = 0;
      for (const k of this.currentCandles.keys()) {
        if (count >= evictCount) break;
        this.currentCandles.delete(k);
        count++;
      }
    }
  }

  /**
   * Get the current (in-progress) candle for a specific pair and interval.
   *
   * @param pair - Trading pair identifier (tokenOut address)
   * @param interval - Candle interval (e.g. "1m")
   * @returns The current candle, or undefined if no trades have been recorded
   */
  getCurrentCandle(
    pair: string,
    interval: CandleInterval,
  ): OHLCVCandle | undefined {
    const key = `${pair}:${interval}`;
    const candle = this.currentCandles.get(key);
    return candle ? { ...candle } : undefined;
  }

  /**
   * Get all current (in-progress) candles across all pairs and intervals.
   * Useful for periodic flushing to the database.
   *
   * @returns Array of all current OHLCVCandle objects (copies, not references)
   */
  getAllCandles(): OHLCVCandle[] {
    return Array.from(this.currentCandles.values()).map((c) => ({ ...c }));
  }

  /**
   * Flush all in-memory candles to PostgreSQL via upsert.
   *
   * Uses Drizzle's onConflictDoUpdate on the composite PK (pair, interval, openTime)
   * to merge new data with any existing rows. This handles the case where multiple
   * server restarts contribute trades to the same candle bucket.
   *
   * @param db - Drizzle ORM database client
   */
  async flushToDb(db: Database): Promise<void> {
    const allCandles = this.getAllCandles();
    if (allCandles.length === 0) return;

    const rows = allCandles.map((c) => ({
      pair: c.pair,
      interval: c.interval,
      openTime: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      tradeCount: c.tradeCount,
    }));

    await db
      .insert(candles)
      .values(rows)
      .onConflictDoUpdate({
        target: [candles.pair, candles.interval, candles.openTime],
        set: {
          high: sql`GREATEST(${candles.high}, excluded.high)`,
          low: sql`LEAST(${candles.low}, excluded.low)`,
          close: sql`excluded.close`,
          volume: sql`excluded.volume`,
          tradeCount: sql`excluded.trade_count`,
        },
      });
  }

  /**
   * Clear all in-memory candles. Useful after flushing to the database
   * or during testing.
   */
  clear() {
    this.currentCandles.clear();
  }
}
