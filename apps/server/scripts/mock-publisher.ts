/**
 * Mock Trade Publisher — Emits fake trade events to Redis for testing
 *
 * This standalone script simulates the trade processor by generating
 * realistic-looking UnifiedTrade events and publishing them to Redis.
 *
 * It performs two operations for each trade:
 * 1. PUBLISH to "trades:base" or "trades:solana" (for real-time SSE streaming)
 * 2. ZADD to "recent:base" or "recent:solana" sorted set (for REST API cache)
 *
 * Publishes one trade every 200ms, alternating between chains.
 *
 * Usage:
 *   bun run apps/server/scripts/mock-publisher.ts
 *
 * Environment:
 *   REDIS_URL — Redis connection URL (default: redis://localhost:6379)
 */

import Redis from "ioredis";
import type { UnifiedTrade } from "@trade-monitor/shared";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const PUBLISH_INTERVAL_MS = 200;

// ---------------------------------------------------------------------------
// Mock data pools — used to generate realistic-looking trades
// ---------------------------------------------------------------------------

/** Random token addresses for Base (EVM-style 0x... addresses) */
const BASE_TOKENS = [
  { address: "0x1a2b3c4d5e6f7890abcdef1234567890abcdef01", symbol: "PEPE", decimals: 18 },
  { address: "0x2b3c4d5e6f7890abcdef1234567890abcdef0102", symbol: "DEGEN", decimals: 18 },
  { address: "0x3c4d5e6f7890abcdef1234567890abcdef010203", symbol: "BRETT", decimals: 18 },
  { address: "0x4d5e6f7890abcdef1234567890abcdef01020304", symbol: "TOSHI", decimals: 18 },
  { address: "0x5e6f7890abcdef1234567890abcdef0102030405", symbol: "HIGHER", decimals: 18 },
];

/** Random token addresses for Solana */
const SOLANA_TOKENS = [
  { address: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", symbol: "POPCAT", decimals: 9 },
  { address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", decimals: 5 },
  { address: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", symbol: "WIF", decimals: 6 },
  { address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", decimals: 6 },
  { address: "MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5", symbol: "MEW", decimals: 5 },
];

/** Stablecoin/native tokens used as the "base" side of trades */
const BASE_STABLES = [
  { address: "0x4200000000000000000000000000000000000006", symbol: "WETH", decimals: 18 },
  { address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", symbol: "USDC", decimals: 6 },
];

const SOLANA_STABLES = [
  { address: "So11111111111111111111111111111111111111112", symbol: "SOL", decimals: 9 },
  { address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", decimals: 6 },
];

/** DEX names per chain */
const BASE_DEXES = ["uniswap_v2", "uniswap_v3", "aerodrome_amm", "sushiswap_v2"];
const SOLANA_DEXES = ["raydium_amm_v4", "jupiter", "orca_whirlpool", "meteora_dlmm"];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Pick a random element from an array */
function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

/** Generate a random hex string of given byte length */
function randomHex(bytes: number): string {
  const chars = "0123456789abcdef";
  let result = "0x";
  for (let i = 0; i < bytes * 2; i++) {
    result += chars[Math.floor(Math.random() * 16)];
  }
  return result;
}

/** Generate a random Solana-style base58 address (simplified) */
function randomSolanaAddress(): string {
  const chars = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let result = "";
  for (let i = 0; i < 44; i++) {
    result += chars[Math.floor(Math.random() * chars.length)];
  }
  return result;
}

/**
 * Generate a mock UnifiedTrade for the given chain.
 *
 * Randomly decides between a buy trade (stable -> token) and a sell trade
 * (token -> stable), then generates realistic amounts.
 */
function generateMockTrade(chain: "base" | "solana"): UnifiedTrade {
  const isBuy = Math.random() > 0.4; // 60% buys, 40% sells
  const isBase = chain === "base";

  const stables = isBase ? BASE_STABLES : SOLANA_STABLES;
  const tokens = isBase ? BASE_TOKENS : SOLANA_TOKENS;
  const dexes = isBase ? BASE_DEXES : SOLANA_DEXES;

  const stable = pick(stables);
  const token = pick(tokens);
  const dex = pick(dexes);

  // Generate a realistic amount in base units
  // For stablecoins, amounts are typically in the hundreds to thousands
  const stableAmount = (Math.random() * 10_000 + 10) * 10 ** stable.decimals;
  // Token amount derived from a random "price"
  const price = Math.random() * 100 + 0.0001;
  const tokenAmount = (stableAmount / 10 ** stable.decimals / price) * 10 ** token.decimals;

  const tokenIn = isBuy
    ? { address: stable.address, symbol: stable.symbol, decimals: stable.decimals, amount: Math.floor(stableAmount).toString() }
    : { address: token.address, symbol: token.symbol, decimals: token.decimals, amount: Math.floor(tokenAmount).toString() };

  const tokenOut = isBuy
    ? { address: token.address, symbol: token.symbol, decimals: token.decimals, amount: Math.floor(tokenAmount).toString() }
    : { address: stable.address, symbol: stable.symbol, decimals: stable.decimals, amount: Math.floor(stableAmount).toString() };

  return {
    id: crypto.randomUUID(),
    chain,
    dex,
    type: isBuy ? "buy" : "sell",
    txHash: isBase ? randomHex(32) : randomSolanaAddress(),
    blockNumber: Math.floor(Math.random() * 1_000_000) + 20_000_000,
    timestamp: Date.now(),
    maker: isBase ? randomHex(20) : randomSolanaAddress(),
    tokenIn,
    tokenOut,
    poolAddress: isBase ? randomHex(20) : randomSolanaAddress(),
  };
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------

async function main() {
  console.log(`Connecting to Redis at ${REDIS_URL}...`);
  const redis = new Redis(REDIS_URL);

  console.log("Mock publisher started. Publishing a trade every 200ms...");
  console.log("Press Ctrl+C to stop.\n");

  let count = 0;

  const interval = setInterval(async () => {
    // Alternate between chains
    const chain: "base" | "solana" = count % 2 === 0 ? "base" : "solana";
    const trade = generateMockTrade(chain);
    const json = JSON.stringify(trade);

    // Publish to Pub/Sub channel for real-time streaming
    await redis.publish(`trades:${chain}`, json);

    // Also add to the sorted set for the REST API cache
    // Score = timestamp for time-ordered retrieval
    await redis.zadd(`recent:${chain}`, trade.timestamp, json);

    // Trim the sorted set to keep only the latest 1000 entries
    await redis.zremrangebyrank(`recent:${chain}`, 0, -1001);

    count++;
    const symbol = trade.type === "buy"
      ? `${trade.tokenIn.symbol} -> ${trade.tokenOut.symbol}`
      : `${trade.tokenIn.symbol} -> ${trade.tokenOut.symbol}`;
    console.log(
      `[${count}] ${chain.padEnd(6)} ${trade.dex.padEnd(20)} ${trade.type.padEnd(4)} ${symbol}`,
    );
  }, PUBLISH_INTERVAL_MS);

  // Graceful shutdown on Ctrl+C
  process.on("SIGINT", async () => {
    console.log("\nShutting down mock publisher...");
    clearInterval(interval);
    await redis.quit();
    process.exit(0);
  });
}

main().catch(console.error);
