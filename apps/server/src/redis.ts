/**
 * Redis Manager — Pub/Sub subscriber and cache reader
 *
 * This module manages two separate Redis connections:
 * 1. `subscriber` — dedicated to Redis Pub/Sub. Once a connection calls
 *    SUBSCRIBE, it can only receive messages (Redis protocol limitation).
 * 2. `client` — used for regular commands like ZREVRANGE to read cached
 *    recent trades from sorted sets.
 *
 * Architecture:
 * - The processor apps publish trades to channels: "trades:base", "trades:solana"
 * - The processor also writes trades to sorted sets: "recent:base", "recent:solana"
 *   with the trade timestamp as the score, enabling time-ordered retrieval.
 * - This manager subscribes to the trade channels and forwards parsed trades
 *   to a handler callback (typically the SSE broadcaster + candle builder).
 * - The getRecentTrades method reads from the sorted sets for the REST API.
 */

import Redis from "ioredis";
import type { UnifiedTrade } from "@trade-monitor/shared";

/** No message for this long → consider subscription unhealthy */
const HEALTH_STALE_MS = 30_000;

/** How often to check subscription health */
const HEALTH_CHECK_INTERVAL_MS = 10_000;

export class RedisManager {
  /** Dedicated connection for Pub/Sub subscriptions (cannot run other commands) */
  private subscriber: Redis;

  /** General-purpose connection for reading cache data (sorted sets, etc.) */
  private client: Redis;

  /** Timestamp of last received message (for health checking) */
  private lastMessageTime = 0;

  /** Health check interval handle */
  private healthCheckInterval: ReturnType<typeof setInterval> | null = null;

  /** Stored handler for resubscription */
  private tradeHandler: ((trade: UnifiedTrade) => void) | null = null;

  /** Redis URL for reconnection */
  private redisUrl: string;

  /**
   * Create a new RedisManager with two connections to the given Redis URL.
   *
   * @param url - Redis connection URL. Defaults to REDIS_URL env var or localhost.
   */
  constructor(url?: string) {
    this.redisUrl = url ?? process.env.REDIS_URL ?? "redis://localhost:6379";
    this.client = new Redis(this.redisUrl, { lazyConnect: true });
    this.subscriber = new Redis(this.redisUrl, { lazyConnect: true });
  }

  /** Whether the subscription is healthy (received a message recently) */
  get isHealthy(): boolean {
    if (this.lastMessageTime === 0) return true; // Not started yet
    return Date.now() - this.lastMessageTime < HEALTH_STALE_MS;
  }

  /**
   * Subscribe to trade channels and invoke the handler for each incoming trade.
   *
   * Subscribes to both "trades:base" and "trades:solana" channels.
   * When a message arrives, it is parsed from JSON into a UnifiedTrade and
   * passed to the handler callback.
   *
   * @param handler - Callback invoked with each parsed UnifiedTrade
   */
  async subscribeTrades(handler: (trade: UnifiedTrade) => void) {
    this.tradeHandler = handler;
    await this.subscriber.connect();
    await this.subscriber.subscribe("trades:base", "trades:solana");
    this.subscriber.on("message", (_channel: string, message: string) => {
      this.lastMessageTime = Date.now();
      try {
        const trade = JSON.parse(message) as UnifiedTrade;
        handler(trade);
      } catch {
        // Silently skip malformed messages to avoid crashing the subscriber
        console.error("Failed to parse trade message:", message);
      }
    });

    // Start health check: if no messages for HEALTH_STALE_MS, resubscribe
    this.healthCheckInterval = setInterval(async () => {
      if (this.lastMessageTime > 0 && !this.isHealthy) {
        console.warn("[redis] No messages for 30s, resubscribing...");
        try {
          await this.subscriber.unsubscribe("trades:base", "trades:solana");
          await this.subscriber.subscribe("trades:base", "trades:solana");
          this.lastMessageTime = Date.now();
        } catch (err: any) {
          console.error("[redis] Resubscribe failed:", err.message);
        }
      }
    }, HEALTH_CHECK_INTERVAL_MS);
  }

  /**
   * Retrieve recent trades from Redis sorted sets, ordered newest-first.
   *
   * The sorted sets use trade timestamps as scores, so ZREVRANGE gives us
   * the most recent trades. If no chain is specified, trades from all chains
   * are merged and re-sorted by timestamp.
   *
   * @param chain - Optional chain filter: "base" or "solana"
   * @param limit - Maximum number of trades to return (default: 50)
   * @returns Array of UnifiedTrade objects, sorted by timestamp descending
   */
  async getRecentTrades(
    chain?: string,
    limit = 50,
  ): Promise<UnifiedTrade[]> {
    // If a specific chain is requested, read only that sorted set
    if (chain) {
      const key = `recent:${chain}`;
      const entries = await this.client.zrevrange(key, 0, limit - 1);
      return entries.map((e) => JSON.parse(e) as UnifiedTrade);
    }

    // No chain specified — merge results from all chains using two-pointer merge
    // Both arrays are already sorted desc (from ZREVRANGE), so we can merge in O(n)
    const [baseRaw, solanaRaw] = await Promise.all([
      this.client.zrevrange("recent:base", 0, limit - 1),
      this.client.zrevrange("recent:solana", 0, limit - 1),
    ]);

    const baseTrades = baseRaw.map((e) => JSON.parse(e) as UnifiedTrade);
    const solanaTrades = solanaRaw.map((e) => JSON.parse(e) as UnifiedTrade);

    // Two-pointer merge (both sorted desc by timestamp)
    const merged: UnifiedTrade[] = [];
    let i = 0;
    let j = 0;
    while (merged.length < limit && (i < baseTrades.length || j < solanaTrades.length)) {
      if (i >= baseTrades.length) {
        merged.push(solanaTrades[j++]);
      } else if (j >= solanaTrades.length) {
        merged.push(baseTrades[i++]);
      } else if (baseTrades[i].timestamp >= solanaTrades[j].timestamp) {
        merged.push(baseTrades[i++]);
      } else {
        merged.push(solanaTrades[j++]);
      }
    }

    return merged;
  }

  /**
   * Gracefully close both Redis connections.
   * Should be called during server shutdown.
   */
  async disconnect() {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
    }
    // Use disconnect() instead of quit() for connections that may not be connected
    this.subscriber.disconnect();
    this.client.disconnect();
  }
}
