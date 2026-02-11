/**
 * Solana chain processor orchestrator.
 *
 * Wires together the Solana subscriber, decoder, and publisher into a
 * complete processing pipeline:
 *
 *   RPC WebSocket → SolanaSubscriber → decoder → TradePublisher → Redis + Postgres
 *
 * This is the Solana counterpart of base/index.ts. The architecture is
 * identical — only the subscriber and decoder differ between chains.
 */

import Redis from "ioredis";
import { Connection } from "@solana/web3.js";
import { SolanaSubscriber } from "./subscriber";
import { TradePublisher } from "../common/publisher";
import { TokenMetadataCache } from "../common/token-metadata-cache";
import { createSolanaTokenFetcher } from "../common/token-fetchers";
import { enrichTradeWithSymbols } from "../common/enrich-trade";
import { getSolanaConfig } from "../types";
import type { Database } from "@trade-monitor/db";

/**
 * Start the Solana chain processor.
 *
 * Called by run.ts when --chain=solana is specified.
 *
 * @param options - Optional configuration overrides
 * @param options.redisUrl - Redis connection URL (defaults to REDIS_URL env or localhost)
 * @param options.db - Pre-configured database client (if null, skips Postgres writes)
 */
export async function startSolanaProcessor(options?: {
  redisUrl?: string;
  db?: Database | null;
}): Promise<{ subscriber: SolanaSubscriber; publisher: TradePublisher }> {
  const redisUrl = options?.redisUrl ?? process.env.REDIS_URL ?? "redis://localhost:6379";

  console.log("[solana] Starting Solana chain processor...");

  // Create Redis client for publishing trades
  const redis = new Redis(redisUrl, {
    retryStrategy(times) {
      const delay = Math.min(times * 50, 2000);
      return delay;
    },
    maxRetriesPerRequest: 3,
  });

  redis.on("error", (err) => {
    console.error("[solana] Redis error:", err.message);
  });

  redis.on("connect", () => {
    console.log("[solana] Redis connected");
  });

  // Create the trade publisher (Redis + Postgres)
  const publisher = new TradePublisher(redis, options?.db ?? null);
  publisher.startBatchFlush();

  // Create a Solana connection for token metadata RPC calls
  const config = getSolanaConfig();
  const metadataConnection = new Connection(config.rpcUrl, {
    commitment: "confirmed",
  });

  // Create the token metadata cache (in-memory → Postgres → RPC)
  const tokenCache = new TokenMetadataCache(
    createSolanaTokenFetcher(metadataConnection),
    options?.db ?? null,
  );

  // Create the Solana subscriber
  const subscriber = new SolanaSubscriber();

  // Wire the subscriber to the publisher:
  // Enrich trades with token symbols before publishing
  subscriber.onTrade(async (trade) => {
    try {
      const enriched = await enrichTradeWithSymbols(trade, tokenCache);
      await publisher.publish(enriched);
    } catch (error) {
      console.error("[solana] Failed to publish trade:", error);
    }
  });

  // Connect and start listening
  await subscriber.connect();

  console.log("[solana] Solana chain processor is running");

  // Graceful shutdown
  const shutdown = async () => {
    console.log("[solana] Shutting down...");
    await subscriber.disconnect();
    await publisher.shutdown();
    tokenCache.clear();
    redis.disconnect();
    console.log("[solana] Shutdown complete");
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return { subscriber, publisher };
}
