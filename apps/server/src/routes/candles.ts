/**
 * Candles Route — OHLCV candlestick data REST endpoint
 *
 * Provides historical candle data from PostgreSQL for charting.
 * The candle data is aggregated from raw trades by the CandleBuilder and
 * periodically flushed to the database.
 *
 * Endpoint:
 *   GET /api/candles/:pair/:interval
 *
 * Path params:
 *   - pair: Token address or pair identifier
 *   - interval: Candle interval ("1m", "5m", "15m", "1h", "4h", "1d")
 *
 * Query params:
 *   - from: Start time as unix timestamp in seconds (optional)
 *   - to: End time as unix timestamp in seconds (optional, default: now)
 *
 * Response: JSON array of OHLCVCandle objects sorted by time ascending.
 *
 * This route requires a database connection. If the DB is unavailable,
 * it returns a 503 error.
 */

import { Hono } from "hono";
import { eq, and, gte, lte, desc } from "drizzle-orm";
import type { Database } from "@trade-monitor/db";
import { candles } from "@trade-monitor/db";
import type { CandleInterval, OHLCVCandle } from "@trade-monitor/shared";
import { CANDLE_INTERVALS } from "@trade-monitor/shared";

/** Valid candle intervals for request validation */
const VALID_INTERVALS = new Set(Object.keys(CANDLE_INTERVALS));

/** Default maximum number of candles to return when no time range is specified */
const DEFAULT_LIMIT = 500;

/**
 * Create the candles router with an injected database connection.
 *
 * @param db - Drizzle ORM database client (nullable for environments without DB)
 * @returns Hono app instance with /api/candles/:pair/:interval route
 */
export function createCandlesRouter(db: Database | null): Hono {
  const app = new Hono();

  /**
   * GET /api/candles/:pair/:interval
   *
   * Fetches OHLCV candle data from PostgreSQL for the specified pair and interval.
   * Results are sorted by time ascending for direct use with charting libraries.
   */
  app.get("/api/candles/:pair/:interval", async (c) => {
    const { pair, interval } = c.req.param();

    // Validate the interval parameter
    if (!VALID_INTERVALS.has(interval)) {
      return c.json(
        {
          error: `Invalid interval: ${interval}. Valid intervals: ${Array.from(VALID_INTERVALS).join(", ")}`,
        },
        400,
      );
    }

    // Parse and validate optional time range query parameters
    const fromStr = c.req.query("from");
    const toStr = c.req.query("to");
    const from = fromStr ? Number(fromStr) : undefined;
    const to = toStr ? Number(toStr) : undefined;

    if (from !== undefined && (isNaN(from) || from < 0)) {
      return c.json({ error: "Invalid 'from' parameter: must be a non-negative number" }, 400);
    }
    if (to !== undefined && (isNaN(to) || to < 0)) {
      return c.json({ error: "Invalid 'to' parameter: must be a non-negative number" }, 400);
    }
    if (from !== undefined && to !== undefined && from > to) {
      return c.json({ error: "'from' must be less than or equal to 'to'" }, 400);
    }

    // If no database connection is available, return 503
    if (!db) {
      return c.json({ error: "Database not available" }, 503);
    }

    try {
      // Build the query conditions:
      // Always filter by pair and interval; optionally filter by time range
      const conditions = [
        eq(candles.pair, pair),
        eq(candles.interval, interval),
      ];

      if (from !== undefined) {
        conditions.push(gte(candles.openTime, from));
      }
      if (to !== undefined) {
        conditions.push(lte(candles.openTime, to));
      }

      // When no time range is specified, limit results to avoid unbounded queries.
      // We fetch the most recent N candles by ordering DESC with a limit,
      // then re-sort ascending for the response.
      const hasTimeRange = from !== undefined || to !== undefined;

      let rows;
      if (hasTimeRange) {
        rows = await db
          .select()
          .from(candles)
          .where(and(...conditions))
          .orderBy(candles.openTime);
      } else {
        rows = await db
          .select()
          .from(candles)
          .where(and(...conditions))
          .orderBy(desc(candles.openTime))
          .limit(DEFAULT_LIMIT);
        rows.reverse(); // Back to ascending order
      }

      // Map database rows to OHLCVCandle objects
      const result: OHLCVCandle[] = rows.map((row) => ({
        pair: row.pair,
        interval: row.interval as CandleInterval,
        time: row.openTime,
        open: row.open,
        high: row.high,
        low: row.low,
        close: row.close,
        volume: row.volume,
        tradeCount: row.tradeCount,
      }));

      return c.json(result);
    } catch (error) {
      console.error("Failed to fetch candles:", error);
      return c.json({ error: "Failed to fetch candle data" }, 500);
    }
  });

  return app;
}
