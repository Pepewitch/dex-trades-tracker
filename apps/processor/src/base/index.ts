/**
 * Base chain processor orchestrator.
 *
 * This module wires together the Base chain subscriber, decoder, and publisher
 * into a complete processing pipeline:
 *
 *   RPC WebSocket → BaseSubscriber → decoder → TradePublisher → Redis + Postgres
 *
 * It handles:
 * - Creating and connecting all components
 * - Registering the publisher as the trade handler
 * - Graceful shutdown on SIGINT/SIGTERM
 * - Error handling and logging
 */

import Redis from "ioredis";
import { createPublicClient, http, type PublicClient } from "viem";
import { base } from "viem/chains";
import { BaseSubscriber } from "./subscriber";
import { TradePublisher } from "../common/publisher";
import { TokenMetadataCache } from "../common/token-metadata-cache";
import { createEvmTokenFetcher } from "../common/token-fetchers";
import { enrichTradeWithSymbols } from "../common/enrich-trade";
import { getBaseConfig } from "../types";
import type { Database } from "@trade-monitor/db";

/**
 * Start the Base chain processor.
 *
 * This is the main entry point called by run.ts when --chain=base is specified.
 * It creates the subscriber and publisher, wires them together, and starts
 * processing swap events from the Base chain.
 *
 * @param options - Optional configuration overrides
 * @param options.redisUrl - Redis connection URL (defaults to REDIS_URL env or localhost)
 * @param options.db - Pre-configured database client (if null, skips Postgres writes)
 */
export async function startBaseProcessor(options?: {
  redisUrl?: string;
  db?: Database | null;
}): Promise<{ subscriber: BaseSubscriber; publisher: TradePublisher }> {
  const redisUrl = options?.redisUrl ?? process.env.REDIS_URL ?? "redis://localhost:6379";

  console.log("[base] Starting Base chain processor...");

  // Create Redis client for publishing trades
  const redis = new Redis(redisUrl, {
    // Reconnect on disconnect with exponential backoff
    retryStrategy(times) {
      const delay = Math.min(times * 50, 2000);
      return delay;
    },
    maxRetriesPerRequest: 3,
  });

  redis.on("error", (err) => {
    console.error("[base] Redis error:", err.message);
  });

  redis.on("connect", () => {
    console.log("[base] Redis connected");
  });

  // Create the trade publisher (Redis + Postgres)
  const publisher = new TradePublisher(redis, options?.db ?? null);
  publisher.startBatchFlush();

  // Create a viem HTTP client for token metadata RPC calls
  const config = getBaseConfig();
  const httpClient = createPublicClient({
    chain: base,
    transport: http(config.rpcUrl),
  });

  // Create the token metadata cache (in-memory → Postgres → RPC)
  // Cast needed: Base chain client includes OP-stack deposit txn types that
  // don't match the generic PublicClient expected by createEvmTokenFetcher
  const tokenCache = new TokenMetadataCache(
    createEvmTokenFetcher(httpClient as PublicClient),
    options?.db ?? null,
  );

  // Create the Base chain subscriber
  const subscriber = new BaseSubscriber();

  // Wire the subscriber to the publisher:
  // Every time a trade is decoded, enrich with token symbols then publish
  subscriber.onTrade(async (trade) => {
    try {
      const enriched = await enrichTradeWithSymbols(trade, tokenCache);
      await publisher.publish(enriched);
    } catch (error) {
      console.error("[base] Failed to publish trade:", error);
    }
  });

  // Connect to the Base chain RPC and start listening
  await subscriber.connect();

  console.log("[base] Base chain processor is running");

  // Set up graceful shutdown handlers
  const shutdown = async () => {
    console.log("[base] Shutting down...");
    await subscriber.disconnect();
    await publisher.shutdown();
    tokenCache.clear();
    redis.disconnect();
    console.log("[base] Shutdown complete");
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return { subscriber, publisher };
}
