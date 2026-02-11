/**
 * Trade publisher — distributes decoded trades to Redis and PostgreSQL.
 *
 * This module sits between the chain subscribers and the storage layer.
 * When a subscriber emits a UnifiedTrade, the publisher:
 *
 * 1. Publishes the trade to a Redis Pub/Sub channel (`trades:{chain}`)
 *    for real-time WebSocket delivery to connected clients.
 *
 * 2. Adds the trade to a Redis sorted set (`recent:{chain}`) scored by
 *    timestamp, keeping only the most recent 500 trades per chain.
 *    This powers the "recent trades" REST endpoint.
 *
 * 3. Buffers trades and batch-inserts them into PostgreSQL every 2 seconds
 *    via Drizzle ORM. Batch writing reduces database load compared to
 *    individual inserts for each trade.
 *
 * The publisher is chain-agnostic — it works with any UnifiedTrade
 * regardless of which chain produced it.
 */

import type Redis from "ioredis";
import type { UnifiedTrade } from "../types";
import type { Database } from "@trade-monitor/db";

// ----- Configuration -----

/** How often to flush the batch buffer to PostgreSQL (in milliseconds) */
const BATCH_FLUSH_INTERVAL_MS = 2_000;

/** Maximum number of recent trades to keep in the Redis sorted set per chain */
const MAX_RECENT_TRADES = 500;

/** If buffer exceeds this, flush immediately (high-water mark) */
const HIGH_WATER_MARK = 5000;

/** Maximum consecutive flush failures before dropping the batch */
const MAX_RETRIES = 3;

/** Maximum number of recent trade IDs to track for deduplication */
const MAX_DEDUP_IDS = 10_000;

// ----- Publisher class -----

/**
 * Publishes trades to Redis (real-time + recent cache) and PostgreSQL (persistent storage).
 *
 * Usage:
 *   const publisher = new TradePublisher(redisClient, db);
 *   subscriber.onTrade((trade) => publisher.publish(trade));
 *   publisher.startBatchFlush();
 *   // ... later ...
 *   await publisher.shutdown();
 */
export class TradePublisher {
  /** Redis client for Pub/Sub and sorted sets */
  private redis: Redis;

  /** Drizzle ORM database client for PostgreSQL writes */
  private db: Database | null;

  /** Buffer of trades waiting to be flushed to PostgreSQL */
  private buffer: UnifiedTrade[] = [];

  /** Handle for the periodic batch flush timer */
  private flushTimer: ReturnType<typeof setInterval> | null = null;

  /** Whether the publisher is currently shutting down */
  private isShuttingDown = false;

  /** Consecutive flush failures counter */
  private failedFlushCount = 0;

  /** Recent trade IDs for deduplication */
  private recentTradeIds = new Set<string>();

  /**
   * @param redis - Connected ioredis client
   * @param db - Drizzle database client (or null to skip Postgres writes, e.g. in tests)
   */
  constructor(redis: Redis, db: Database | null = null) {
    this.redis = redis;
    this.db = db;
  }

  /**
   * Publish a single trade to Redis (Pub/Sub + sorted set).
   * Also buffers the trade for the next PostgreSQL batch insert.
   *
   * @param trade - The decoded UnifiedTrade to publish
   */
  async publish(trade: UnifiedTrade): Promise<void> {
    if (this.isShuttingDown) return;

    // Dedup: skip if we've already seen this trade ID
    if (this.recentTradeIds.has(trade.id)) return;
    this.recentTradeIds.add(trade.id);

    // Evict oldest dedup entries if over limit
    if (this.recentTradeIds.size > MAX_DEDUP_IDS) {
      const iter = this.recentTradeIds.values();
      const evictCount = MAX_DEDUP_IDS / 2;
      for (let i = 0; i < evictCount; i++) {
        const val = iter.next().value;
        if (val !== undefined) this.recentTradeIds.delete(val);
      }
    }

    const serialized = JSON.stringify(trade);
    const channel = `trades:${trade.chain}`;
    const sortedSetKey = `recent:${trade.chain}`;

    // Publish to Pub/Sub channel for real-time WebSocket delivery
    await this.redis.publish(channel, serialized);

    // Add to sorted set (scored by timestamp) for "recent trades" queries
    await this.redis.zadd(sortedSetKey, trade.timestamp, serialized);

    // Trim sorted set to keep only the most recent MAX_RECENT_TRADES entries.
    await this.redis.zremrangebyrank(sortedSetKey, 0, -(MAX_RECENT_TRADES + 1));

    // Buffer for batch PostgreSQL insert
    this.buffer.push(trade);

    // High-water mark: flush immediately if buffer is very large
    if (this.buffer.length >= HIGH_WATER_MARK) {
      await this.flush();
    }
  }

  /**
   * Start the periodic batch flush timer.
   * Trades buffered since the last flush are inserted into PostgreSQL.
   */
  startBatchFlush(): void {
    if (this.flushTimer) return; // Already running

    this.flushTimer = setInterval(async () => {
      await this.flush();
    }, BATCH_FLUSH_INTERVAL_MS);
  }

  /**
   * Flush all buffered trades to PostgreSQL.
   * Called automatically by the timer, but can also be called manually.
   */
  async flush(): Promise<void> {
    if (this.buffer.length === 0) return;

    // Swap out the buffer so new trades don't interfere with the insert
    const batch = this.buffer;
    this.buffer = [];

    // If no database client is configured, just drain the buffer without persisting
    if (!this.db) return;

    try {
      // Dynamically import the schema to avoid circular dependency issues
      const { trades } = await import("@trade-monitor/db");

      // Batch insert all trades. Drizzle's .values() accepts an array.
      await this.db.insert(trades).values(
        batch.map((t) => ({
          id: t.id,
          chain: t.chain,
          dex: t.dex,
          type: t.type,
          txHash: t.txHash,
          blockNumber: t.blockNumber,
          timestamp: t.timestamp,
          maker: t.maker,
          tokenIn: t.tokenIn,
          tokenOut: t.tokenOut,
          poolAddress: t.poolAddress,
        })),
      );
    } catch (error) {
      this.failedFlushCount++;
      if (this.failedFlushCount >= MAX_RETRIES) {
        // Drop the batch after too many consecutive failures
        console.error(
          `[publisher] Batch insert failed ${this.failedFlushCount} times, dropping ${batch.length} trades:`,
          error,
        );
        this.failedFlushCount = 0;
      } else {
        // Put the trades back in the buffer for retry
        console.error("[publisher] Batch insert failed, will retry:", error);
        this.buffer.unshift(...batch);
      }
      return;
    }
    // Reset failure counter on success
    this.failedFlushCount = 0;
  }

  /**
   * Gracefully shut down the publisher.
   * Stops the flush timer and performs a final flush of any remaining trades.
   */
  async shutdown(): Promise<void> {
    this.isShuttingDown = true;

    // Stop the periodic flush
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }

    // Final flush to persist any remaining buffered trades
    await this.flush();
  }

  /** Get the current buffer size (useful for monitoring) */
  get bufferSize(): number {
    return this.buffer.length;
  }
}
