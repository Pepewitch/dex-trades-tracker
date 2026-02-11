import { pgTable, text, integer, timestamp, primaryKey } from "drizzle-orm/pg-core";

/**
 * Token metadata cache table — stores symbol, name, and decimals for tokens
 * seen across all chains. Populated lazily by the processor's
 * TokenMetadataCache (Tier 2 of the cache hierarchy).
 *
 * Composite primary key: (chain, address) so each token is stored once per chain.
 * Uses onConflictDoUpdate for upserts when the same token is fetched again.
 */
export const tokenMetadata = pgTable(
  "token_metadata",
  {
    /** Chain identifier: "base", "solana" */
    chain: text("chain").notNull(),
    /** Token contract/mint address */
    address: text("address").notNull(),
    /** Human-readable symbol (e.g. "USDC", "WETH"). Null if RPC fetch failed. */
    symbol: text("symbol"),
    /** Token name (e.g. "USD Coin", "Wrapped Ether"). Null if RPC fetch failed. */
    name: text("name"),
    /** Token decimals (e.g. 6, 18). Null if RPC fetch failed. */
    decimals: integer("decimals"),
    /** Row creation timestamp */
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    /** Last update timestamp */
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.chain, table.address] }),
  ],
);
