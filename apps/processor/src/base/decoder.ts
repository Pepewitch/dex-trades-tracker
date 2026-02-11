/**
 * Base chain swap log decoder.
 *
 * Decodes raw EVM log events into UnifiedTrade objects. Supports three
 * swap event formats that cover all major DEXes on Base:
 *
 * 1. **V2 Swap** (Uniswap V2, SushiSwap, PancakeSwap V2, Aerodrome AMM)
 *    - Topic: 0xd78ad95f...
 *    - Data layout: (amount0In, amount1In, amount0Out, amount1Out) as uint256
 *    - Requires pair-cache to resolve token0/token1 and factory
 *
 * 2. **V3 Swap** (Uniswap V3, PancakeSwap V3, Aerodrome SlipStream)
 *    - Topic: 0xc42079f9...
 *    - Data layout: (amount0, amount1, sqrtPriceX96, liquidity, tick) as int256/uint160/uint128/int24
 *    - Amounts are signed: positive = sent to pool (input), negative = sent from pool (output)
 *    - Requires pair-cache to resolve token0/token1 and factory
 *
 * 3. **Balancer V2 Swap** (Balancer V2 Vault)
 *    - Topic: 0x2170c741...
 *    - Topics contain poolId, tokenIn, tokenOut directly
 *    - Data layout: (amountIn, amountOut) as uint256
 *    - No pair-cache needed — all info is in the log itself
 *
 * The decoder routes to the appropriate handler based on the first topic
 * (the event signature hash).
 */

import { decodeAbiParameters, type Log } from "viem";
import type { PairCache, PairInfo } from "../common/pair-cache";
import type { UnifiedTrade, TokenAmount } from "../types";
import {
  SWAP_TOPICS,
  BASE_FACTORIES,
  BALANCER_VAULT,
  classifyTradeType,
} from "../types";

// ----- Helper: Generate a UUID v4 without external deps -----

/**
 * Generate a UUID v4 using crypto.randomUUID (available in Bun and modern Node).
 * Falls back to a simple implementation if not available.
 */
function generateId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Fallback: simple UUID v4 pattern
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ----- ABI parameter definitions for decoding log data -----

/**
 * V2 Swap data parameters:
 * Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)
 */
const V2_DATA_PARAMS = [
  { name: "amount0In", type: "uint256" },
  { name: "amount1In", type: "uint256" },
  { name: "amount0Out", type: "uint256" },
  { name: "amount1Out", type: "uint256" },
] as const;

/**
 * V3 Swap data parameters:
 * Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)
 * Note: amount0 and amount1 are SIGNED integers.
 */
const V3_DATA_PARAMS = [
  { name: "amount0", type: "int256" },
  { name: "amount1", type: "int256" },
  { name: "sqrtPriceX96", type: "uint160" },
  { name: "liquidity", type: "uint128" },
  { name: "tick", type: "int24" },
] as const;

/**
 * Balancer V2 Swap data parameters:
 * Swap(bytes32 indexed poolId, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut)
 */
const BALANCER_DATA_PARAMS = [
  { name: "amountIn", type: "uint256" },
  { name: "amountOut", type: "uint256" },
] as const;

// ----- Types for the raw log we expect -----

/** Minimal log type needed by the decoder (compatible with viem Log type) */
export interface SwapLog {
  /** The contract address that emitted the log */
  address: string;
  /** Log topics array — topic[0] is the event signature hash */
  topics: readonly string[];
  /** ABI-encoded data payload */
  data: string;
  /** Block number where the log was emitted */
  blockNumber: bigint | number;
  /** Transaction hash containing this log */
  transactionHash: string;
}

// ----- Decoder options -----

/** Options passed to the decoder to configure how trades are built */
export interface DecoderOptions {
  /** The pair cache for looking up token0/token1/factory (required for V2/V3) */
  pairCache: PairCache;
  /** Block timestamp in seconds (used to compute trade timestamp in ms) */
  blockTimestamp?: number;
}

// ----- Main decoder function -----

/**
 * Decode a swap log into a UnifiedTrade.
 *
 * Routes to the appropriate sub-decoder based on topic[0]:
 * - V2 topic → decodeV2Swap
 * - V3 topic → decodeV3Swap
 * - Balancer topic → decodeBalancerSwap
 *
 * @param log - The raw log event from eth_getLogs or eth_subscribe
 * @param options - Decoder configuration (pair cache, timestamp)
 * @returns A UnifiedTrade if the log could be decoded, or null if not recognized
 */
export async function decodeSwapLog(
  log: SwapLog,
  options: DecoderOptions,
): Promise<UnifiedTrade | null> {
  const topic0 = log.topics[0];

  if (!topic0) return null;

  switch (topic0) {
    case SWAP_TOPICS.V2:
      return decodeV2Swap(log, options);
    case SWAP_TOPICS.V3:
      return decodeV3Swap(log, options);
    case SWAP_TOPICS.BALANCER:
      return decodeBalancerSwap(log, options);
    default:
      // Unknown event topic — skip silently
      return null;
  }
}

// ----- V2 Swap decoder -----

/**
 * Decode a Uniswap V2-style swap log.
 *
 * The V2 Swap event uses a 4-field data layout where exactly one of
 * amount0In/amount1In is non-zero, and the corresponding opposite amount
 * (amount0Out/amount1Out) gives the output.
 *
 * Direction logic:
 * - If amount0In > 0: user sent token0, received token1
 * - If amount1In > 0: user sent token1, received token0
 */
async function decodeV2Swap(
  log: SwapLog,
  options: DecoderOptions,
): Promise<UnifiedTrade | null> {
  try {
    // Decode the 4 uint256 amounts from log data
    const decoded = decodeAbiParameters(V2_DATA_PARAMS, log.data as `0x${string}`);
    const [amount0In, amount1In, amount0Out, amount1Out] = decoded;

    // Look up token0/token1 and factory from the pair cache
    const pairInfo = await options.pairCache.get(log.address);

    // Determine swap direction based on which amountIn is non-zero
    let tokenIn: TokenAmount;
    let tokenOut: TokenAmount;

    if (amount0In > 0n) {
      // User sent token0 to the pool, received token1
      tokenIn = {
        address: pairInfo.token0,
        decimals: pairInfo.decimals0,
        amount: amount0In.toString(),
      };
      tokenOut = {
        address: pairInfo.token1,
        decimals: pairInfo.decimals1,
        amount: amount1Out.toString(),
      };
    } else {
      // User sent token1 to the pool, received token0
      tokenIn = {
        address: pairInfo.token1,
        decimals: pairInfo.decimals1,
        amount: amount1In.toString(),
      };
      tokenOut = {
        address: pairInfo.token0,
        decimals: pairInfo.decimals0,
        amount: amount0Out.toString(),
      };
    }

    // Extract the 'to' address from topics[2] (the swap recipient)
    const maker = extractAddressFromTopic(log.topics[2] ?? "0x");

    // Identify the DEX from the factory address
    const dex = identifyDexFromFactory(pairInfo.factory);

    // Classify as buy/sell/swap based on which tokens are native/stablecoins
    const type = classifyTradeType("base", tokenIn.address, tokenOut.address);

    return {
      id: generateId(),
      chain: "base",
      dex,
      type,
      txHash: log.transactionHash,
      blockNumber: Number(log.blockNumber),
      timestamp: options.blockTimestamp
        ? options.blockTimestamp * 1000
        : Date.now(),
      maker,
      tokenIn,
      tokenOut,
      poolAddress: log.address.toLowerCase(),
    };
  } catch (error) {
    if (process.env.DEBUG) {
      console.debug("[decoder] Failed to decode V2 swap:", error);
    }
    return null;
  }
}

// ----- V3 Swap decoder -----

/**
 * Decode a Uniswap V3-style swap log.
 *
 * V3 uses signed integers for amounts:
 * - Positive amount = token sent TO the pool (input from the swapper's perspective)
 * - Negative amount = token sent FROM the pool (output to the swapper)
 *
 * Direction logic:
 * - If amount0 > 0: user sent token0 (input), received token1 (output = abs(amount1))
 * - If amount1 > 0: user sent token1 (input), received token0 (output = abs(amount0))
 */
async function decodeV3Swap(
  log: SwapLog,
  options: DecoderOptions,
): Promise<UnifiedTrade | null> {
  try {
    // Decode the signed amounts and other V3-specific fields
    const decoded = decodeAbiParameters(V3_DATA_PARAMS, log.data as `0x${string}`);
    const [amount0, amount1, _sqrtPriceX96, _liquidity, _tick] = decoded;

    // Look up token0/token1 and factory from the pair cache
    const pairInfo = await options.pairCache.get(log.address);

    // Determine swap direction based on which amount is positive (sent to pool)
    let tokenIn: TokenAmount;
    let tokenOut: TokenAmount;

    if (amount0 > 0n) {
      // User sent token0 to pool, received token1
      tokenIn = {
        address: pairInfo.token0,
        decimals: pairInfo.decimals0,
        amount: amount0.toString(),
      };
      tokenOut = {
        address: pairInfo.token1,
        decimals: pairInfo.decimals1,
        amount: abs(amount1).toString(),
      };
    } else {
      // User sent token1 to pool, received token0
      tokenIn = {
        address: pairInfo.token1,
        decimals: pairInfo.decimals1,
        amount: amount1.toString(),
      };
      tokenOut = {
        address: pairInfo.token0,
        decimals: pairInfo.decimals0,
        amount: abs(amount0).toString(),
      };
    }

    // Extract the 'recipient' address from topics[2]
    const maker = extractAddressFromTopic(log.topics[2] ?? "0x");

    // Identify the DEX from the factory address
    const dex = identifyDexFromFactory(pairInfo.factory);

    // Classify as buy/sell/swap
    const type = classifyTradeType("base", tokenIn.address, tokenOut.address);

    return {
      id: generateId(),
      chain: "base",
      dex,
      type,
      txHash: log.transactionHash,
      blockNumber: Number(log.blockNumber),
      timestamp: options.blockTimestamp
        ? options.blockTimestamp * 1000
        : Date.now(),
      maker,
      tokenIn,
      tokenOut,
      poolAddress: log.address.toLowerCase(),
    };
  } catch (error) {
    if (process.env.DEBUG) {
      console.debug("[decoder] Failed to decode V3 swap:", error);
    }
    return null;
  }
}

// ----- Balancer V2 Swap decoder -----

/**
 * Decode a Balancer V2 Vault swap log.
 *
 * Balancer is simpler than V2/V3 because the tokenIn and tokenOut addresses
 * are directly in the log topics (no pair-cache lookup needed).
 *
 * Topics layout:
 * - topics[0] = event signature
 * - topics[1] = poolId (bytes32)
 * - topics[2] = tokenIn (address, left-padded to 32 bytes)
 * - topics[3] = tokenOut (address, left-padded to 32 bytes)
 */
async function decodeBalancerSwap(
  log: SwapLog,
  options: DecoderOptions,
): Promise<UnifiedTrade | null> {
  try {
    // Decode the two uint256 amounts from log data
    const decoded = decodeAbiParameters(BALANCER_DATA_PARAMS, log.data as `0x${string}`);
    const [amountIn, amountOut] = decoded;

    // Extract token addresses directly from topics
    const tokenInAddress = extractAddressFromTopic(log.topics[2] ?? "0x");
    const tokenOutAddress = extractAddressFromTopic(log.topics[3] ?? "0x");

    // For Balancer, we use default decimals of 18 since we don't have the
    // pair cache info. A production system would look up token decimals.
    const tokenIn: TokenAmount = {
      address: tokenInAddress,
      decimals: 18,
      amount: amountIn.toString(),
    };

    const tokenOut: TokenAmount = {
      address: tokenOutAddress,
      decimals: 18,
      amount: amountOut.toString(),
    };

    // Verify this is actually the Balancer Vault
    const dex =
      log.address.toLowerCase() === BALANCER_VAULT.toLowerCase()
        ? "balancer_v2"
        : "unknown_balancer";

    // Classify as buy/sell/swap
    const type = classifyTradeType("base", tokenIn.address, tokenOut.address);

    // Extract poolId from topics[1] — useful as an identifier
    const poolId = log.topics[1] ?? "0x";

    return {
      id: generateId(),
      chain: "base",
      dex,
      type,
      txHash: log.transactionHash,
      blockNumber: Number(log.blockNumber),
      timestamp: options.blockTimestamp
        ? options.blockTimestamp * 1000
        : Date.now(),
      maker: "0x0000000000000000000000000000000000000000", // Balancer vault doesn't expose maker in the Swap event
      tokenIn,
      tokenOut,
      poolAddress: log.address.toLowerCase(),
    };
  } catch (error) {
    if (process.env.DEBUG) {
      console.debug("[decoder] Failed to decode Balancer swap:", error);
    }
    return null;
  }
}

// ----- Utility functions -----

/**
 * Extract a 20-byte Ethereum address from a 32-byte log topic.
 * Topics are left-padded to 32 bytes, so the address is in the last 20 bytes.
 *
 * @param topic - The 32-byte hex string (0x-prefixed)
 * @returns The extracted address (0x-prefixed, lowercase)
 */
function extractAddressFromTopic(topic: string): string {
  // Topics are 66 chars long (0x + 64 hex chars = 32 bytes)
  // An address is 20 bytes = 40 hex chars, located at the end
  return ("0x" + topic.slice(-40)).toLowerCase();
}

/**
 * Get the absolute value of a bigint.
 * Used for V3 swaps where amounts are signed.
 */
function abs(value: bigint): bigint {
  return value < 0n ? -value : value;
}

/**
 * Identify the DEX name from a factory address.
 * Looks up the factory in the BASE_FACTORIES constant map.
 *
 * @param factory - The factory contract address
 * @returns The DEX name (e.g. "uniswap_v2") or "unknown" if not recognized
 */
function identifyDexFromFactory(factory: string): string {
  // Try both the original case and checksummed versions
  const dex = BASE_FACTORIES[factory];
  if (dex) return dex;

  // Try case-insensitive match (factory addresses might not be checksummed)
  const lowerFactory = factory.toLowerCase();
  for (const [addr, name] of Object.entries(BASE_FACTORIES)) {
    if (addr.toLowerCase() === lowerFactory) {
      return name;
    }
  }

  return "unknown";
}

// Export utility functions for testing
export { extractAddressFromTopic, abs, identifyDexFromFactory, generateId };
