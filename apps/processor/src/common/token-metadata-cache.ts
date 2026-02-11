/**
 * Tiered token metadata cache for resolving token symbols.
 *
 * Cache hierarchy (checked in order):
 *   Tier 0: Well-known tokens map (WETH, USDC, SOL, etc.) → instant
 *   Tier 1: In-memory Map (50k entries, LRU eviction) → instant
 *   Tier 2: Postgres token_metadata table → ~1-5ms
 *   Tier 3: RPC call (EVM symbol() / Solana Metaplex) → ~50-200ms
 *
 * After the first RPC call per token, all subsequent lookups reuse the cache.
 * On RPC failure, caches { symbol: null } to prevent repeated failing calls.
 */

import { eq, and } from "drizzle-orm";
import { tokenMetadata } from "@trade-monitor/db";
import { STABLECOINS, NATIVE_TOKENS } from "@trade-monitor/shared";
import type { Database } from "@trade-monitor/db";
import type { TokenMetadataFetcher, TokenMetadataResult } from "./token-fetchers";

// ----- Types -----

interface CachedTokenMetadata {
  symbol: string | null;
  name: string | null;
  decimals: number | null;
}

// ----- Well-known tokens (Tier 0) -----

/** Map of chain:address → metadata for well-known tokens */
const WELL_KNOWN_TOKENS: Map<string, CachedTokenMetadata> = new Map();

// Seed from stablecoins.ts constants
const WELL_KNOWN_LIST: Array<{ chain: string; address: string; symbol: string; name: string; decimals: number }> = [
  // Base stablecoins
  { chain: "base", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", symbol: "USDC", name: "USD Coin", decimals: 6 },
  { chain: "base", address: "0x50c5725949a6f0c72e6c4a641f24049a917db0cb", symbol: "DAI", name: "Dai Stablecoin", decimals: 18 },
  { chain: "base", address: "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca", symbol: "USDbC", name: "Bridged USDC", decimals: 6 },
  { chain: "base", address: "0x4a3a6dd60a34bb2aba60d73b4c88315e9ceb6a3d", symbol: "MIM", name: "Magic Internet Money", decimals: 18 },
  { chain: "base", address: "0xb79dd08ea68a908a97220c76d19a6aa9cbde4376", symbol: "USD+", name: "USD+", decimals: 18 },
  // Base native
  { chain: "base", address: "0x4200000000000000000000000000000000000006", symbol: "WETH", name: "Wrapped Ether", decimals: 18 },
  // Solana stablecoins
  { chain: "solana", address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", name: "USD Coin", decimals: 6 },
  { chain: "solana", address: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", symbol: "USDT", name: "Tether USD", decimals: 6 },
  { chain: "solana", address: "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA", symbol: "USDS", name: "USDS", decimals: 6 },
  { chain: "solana", address: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", symbol: "PYUSD", name: "PayPal USD", decimals: 6 },
  // Solana native
  { chain: "solana", address: "So11111111111111111111111111111111111111112", symbol: "SOL", name: "Wrapped SOL", decimals: 9 },
];

for (const token of WELL_KNOWN_LIST) {
  const key = `${token.chain}:${token.address}`;
  WELL_KNOWN_TOKENS.set(key, { symbol: token.symbol, name: token.name, decimals: token.decimals });
}

// ----- Cache implementation -----

/** Maximum number of entries in the in-memory cache before eviction */
const MAX_SIZE = 50_000;

/**
 * Tiered token metadata cache.
 *
 * Usage:
 *   const cache = new TokenMetadataCache(createEvmTokenFetcher(client), db);
 *   const meta = await cache.get("base", "0x...");
 *   console.log(meta.symbol); // "USDC"
 */
export class TokenMetadataCache {
  /** In-memory cache: key is "chain:address" */
  private cache: Map<string, CachedTokenMetadata> = new Map();

  /** Deduplicates concurrent fetches for the same token */
  private pendingFetches: Map<string, Promise<CachedTokenMetadata>> = new Map();

  /** RPC fetcher for Tier 3 */
  private fetcher: TokenMetadataFetcher;

  /** Optional Postgres client for Tier 2 */
  private db: Database | null;

  constructor(fetcher: TokenMetadataFetcher, db: Database | null) {
    this.fetcher = fetcher;
    this.db = db;
  }

  /**
   * Normalize cache key: lowercase for EVM chains, as-is for Solana.
   */
  private makeKey(chain: string, address: string): string {
    const normalized = chain === "solana" ? address : address.toLowerCase();
    return `${chain}:${normalized}`;
  }

  /**
   * Get token metadata, checking all tiers in order.
   */
  async get(chain: string, address: string): Promise<CachedTokenMetadata> {
    const key = this.makeKey(chain, address);

    // Tier 0: Well-known tokens
    const wellKnown = WELL_KNOWN_TOKENS.get(key);
    if (wellKnown) return wellKnown;

    // Tier 1: In-memory cache — promote to end of Map (LRU)
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }

    // Deduplicate concurrent fetches
    const pending = this.pendingFetches.get(key);
    if (pending) return pending;

    const fetchPromise = this.fetchAndCache(chain, address, key);
    this.pendingFetches.set(key, fetchPromise);

    try {
      return await fetchPromise;
    } finally {
      this.pendingFetches.delete(key);
    }
  }

  /**
   * Convenience wrapper — returns just the symbol (or undefined).
   */
  async getSymbol(chain: string, address: string): Promise<string | undefined> {
    const meta = await this.get(chain, address);
    return meta.symbol ?? undefined;
  }

  /**
   * Fetch from Tier 2 (Postgres) then Tier 3 (RPC), cache the result.
   */
  private async fetchAndCache(
    chain: string,
    address: string,
    key: string,
  ): Promise<CachedTokenMetadata> {
    // Tier 2: Postgres lookup
    if (this.db) {
      try {
        const rows = await this.db
          .select()
          .from(tokenMetadata)
          .where(
            and(
              eq(tokenMetadata.chain, chain),
              eq(tokenMetadata.address, address),
            ),
          )
          .limit(1);

        if (rows.length > 0) {
          const row = rows[0];
          const meta: CachedTokenMetadata = {
            symbol: row.symbol,
            name: row.name,
            decimals: row.decimals,
          };
          this.setInMemory(key, meta);
          return meta;
        }
      } catch (error) {
        console.error(`[token-cache] Postgres lookup failed for ${key}:`, error);
      }
    }

    // Tier 3: RPC fetch
    let result: TokenMetadataResult;
    try {
      console.log(`[token-cache] RPC fetch for ${key}`);
      result = await this.fetcher(address);
    } catch (error) {
      console.error(`[token-cache] RPC fetch failed for ${key}:`, error);
      // Cache failure to prevent repeated failing calls
      result = { symbol: null, name: null, decimals: null };
    }

    const meta: CachedTokenMetadata = {
      symbol: result.symbol,
      name: result.name,
      decimals: result.decimals,
    };

    // Store in memory
    this.setInMemory(key, meta);

    // Persist to Postgres (fire-and-forget)
    if (this.db) {
      this.persistToDb(chain, address, meta).catch((error) => {
        console.error(`[token-cache] Postgres persist failed for ${key}:`, error);
      });
    }

    return meta;
  }

  /**
   * Set a value in the in-memory cache with LRU eviction.
   */
  private setInMemory(key: string, meta: CachedTokenMetadata): void {
    if (this.cache.size >= MAX_SIZE) {
      const evictCount = Math.floor(MAX_SIZE * 0.1);
      let count = 0;
      for (const k of this.cache.keys()) {
        if (count >= evictCount) break;
        this.cache.delete(k);
        count++;
      }
    }
    this.cache.set(key, meta);
  }

  /**
   * Persist token metadata to Postgres with upsert.
   */
  private async persistToDb(
    chain: string,
    address: string,
    meta: CachedTokenMetadata,
  ): Promise<void> {
    if (!this.db) return;

    await this.db
      .insert(tokenMetadata)
      .values({
        chain,
        address,
        symbol: meta.symbol,
        name: meta.name,
        decimals: meta.decimals,
      })
      .onConflictDoUpdate({
        target: [tokenMetadata.chain, tokenMetadata.address],
        set: {
          symbol: meta.symbol,
          name: meta.name,
          decimals: meta.decimals,
          updatedAt: new Date(),
        },
      });
  }

  /** Get the current number of in-memory cached entries */
  get size(): number {
    return this.cache.size;
  }

  /** Clear the in-memory cache */
  clear(): void {
    this.cache.clear();
    this.pendingFetches.clear();
  }
}
