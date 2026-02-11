/**
 * LRU cache for EVM pool/pair metadata (token0, token1, decimals, factory).
 *
 * When the Base chain decoder receives a V2 or V3 swap log, it needs to know
 * which tokens are in the pool (token0/token1) and which factory created it
 * (to attribute the DEX). These values are immutable on-chain, so caching
 * them avoids repeated RPC calls.
 *
 * The cache uses a simple Map with manual size-capping. When the cache exceeds
 * MAX_SIZE entries, the oldest entries (first inserted) are evicted. This is
 * an approximation of LRU — a true LRU would re-insert on access, but for
 * our use case the insertion-order eviction is good enough and simpler.
 *
 * For testing, the cache accepts an injectable fetcher function so we can
 * mock RPC calls without hitting a real node.
 */

import type { PublicClient } from "viem";

// ----- ABI fragments for the on-chain calls we need -----

/** Minimal ABI for reading token0() from a Uniswap-style pair contract */
const token0Abi = [
  {
    inputs: [],
    name: "token0",
    outputs: [{ name: "", type: "address" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

/** Minimal ABI for reading token1() from a Uniswap-style pair contract */
const token1Abi = [
  {
    inputs: [],
    name: "token1",
    outputs: [{ name: "", type: "address" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

/** Minimal ABI for reading decimals() from an ERC-20 token contract */
const decimalsAbi = [
  {
    inputs: [],
    name: "decimals",
    outputs: [{ name: "", type: "uint8" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

/** Minimal ABI for reading factory() from a Uniswap-style pair contract */
const factoryAbi = [
  {
    inputs: [],
    name: "factory",
    outputs: [{ name: "", type: "address" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

// ----- Types -----

/** Metadata about a pool/pair that we cache after the first lookup */
export interface PairInfo {
  /** Address of token0 in the pool */
  token0: string;
  /** Address of token1 in the pool */
  token1: string;
  /** Decimals of token0 */
  decimals0: number;
  /** Decimals of token1 */
  decimals1: number;
  /** Factory address that created this pool */
  factory: string;
}

/**
 * Function signature for fetching pair info from chain.
 * Extracted as a type so we can inject mocks in tests.
 */
export type PairInfoFetcher = (poolAddress: string) => Promise<PairInfo>;

// ----- Cache implementation -----

/** Maximum number of entries in the cache before eviction kicks in */
const MAX_SIZE = 50_000;

/**
 * LRU-approximation cache for pool/pair metadata.
 *
 * Usage:
 *   const cache = new PairCache(createFetcherFromClient(viemClient));
 *   const info = await cache.get("0xPoolAddress");
 */
export class PairCache {
  /** Internal storage: key is lowercase pool address, value is PairInfo */
  private cache: Map<string, PairInfo> = new Map();

  /** The fetcher function to call on cache miss */
  private fetcher: PairInfoFetcher;

  /**
   * @param fetcher - Function to call when the cache doesn't have the pair info.
   *                  In production this calls RPC; in tests this is a mock.
   */
  constructor(fetcher: PairInfoFetcher) {
    this.fetcher = fetcher;
  }

  /**
   * Get pair info for a pool address.
   * Returns from cache if available, otherwise fetches from chain and caches.
   *
   * @param poolAddress - The pool/pair contract address
   * @returns PairInfo with token0, token1, decimals, and factory
   */
  async get(poolAddress: string): Promise<PairInfo> {
    const key = poolAddress.toLowerCase();

    // Cache hit — promote to end of Map (LRU) and return
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }

    // Cache miss — fetch from chain
    const info = await this.fetcher(poolAddress);

    // Evict oldest entries if we've exceeded the size cap.
    // Map iteration order is insertion order, so we delete from the front.
    if (this.cache.size >= MAX_SIZE) {
      const keysToDelete: string[] = [];
      const evictCount = Math.floor(MAX_SIZE * 0.1); // Evict 10% at a time
      let count = 0;
      for (const k of this.cache.keys()) {
        if (count >= evictCount) break;
        keysToDelete.push(k);
        count++;
      }
      for (const k of keysToDelete) {
        this.cache.delete(k);
      }
    }

    // Store the fetched info
    this.cache.set(key, info);
    return info;
  }

  /** Get the current number of cached entries (useful for monitoring) */
  get size(): number {
    return this.cache.size;
  }

  /** Clear the entire cache (useful for testing) */
  clear(): void {
    this.cache.clear();
  }
}

/**
 * Create a PairInfoFetcher that uses a viem PublicClient to read on-chain data.
 *
 * This is the production fetcher — it makes 4 RPC calls (multicall) to get
 * token0, token1, decimals for each token, and the factory address.
 *
 * @param client - A viem PublicClient connected to the target chain
 * @returns A PairInfoFetcher function
 */
export function createFetcherFromClient(client: PublicClient): PairInfoFetcher {
  return async (poolAddress: string): Promise<PairInfo> => {
    const address = poolAddress as `0x${string}`;

    // First batch: get token0, token1, and factory from the pool contract
    const [token0, token1, factory] = await Promise.all([
      client.readContract({
        address,
        abi: token0Abi,
        functionName: "token0",
      }),
      client.readContract({
        address,
        abi: token1Abi,
        functionName: "token1",
      }),
      client.readContract({
        address,
        abi: factoryAbi,
        functionName: "factory",
      }),
    ]);

    // Second batch: get decimals for each token
    const [decimals0, decimals1] = await Promise.all([
      client.readContract({
        address: token0 as `0x${string}`,
        abi: decimalsAbi,
        functionName: "decimals",
      }),
      client.readContract({
        address: token1 as `0x${string}`,
        abi: decimalsAbi,
        functionName: "decimals",
      }),
    ]);

    return {
      token0: token0 as string,
      token1: token1 as string,
      decimals0: Number(decimals0),
      decimals1: Number(decimals1),
      factory: factory as string,
    };
  };
}
