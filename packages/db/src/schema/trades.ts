import { pgTable, text, integer, bigint, timestamp, index, jsonb, uuid } from "drizzle-orm/pg-core";

/**
 * Trades table — stores every DEX swap event captured by the processors.
 * Each row corresponds to one UnifiedTrade from the shared types.
 *
 * Indexes are designed for the two primary query patterns:
 * 1. Recent trades by chain (for the dashboard table)
 * 2. Trades for a specific token pair in a time range (for candle building)
 */
export const trades = pgTable(
  "trades",
  {
    /** UUID primary key */
    id: uuid("id").primaryKey().defaultRandom(),
    /** Chain identifier: "base", "solana" */
    chain: text("chain").notNull(),
    /** DEX name: "uniswap_v2", "jupiter", etc. */
    dex: text("dex").notNull(),
    /** Trade classification: "buy", "sell", "swap" */
    type: text("type").notNull(),
    /** Transaction hash */
    txHash: text("tx_hash").notNull(),
    /** Block number (or slot for Solana) */
    blockNumber: bigint("block_number", { mode: "number" }).notNull(),
    /** Unix timestamp in milliseconds */
    timestamp: bigint("timestamp", { mode: "number" }).notNull(),
    /** Maker wallet address */
    maker: text("maker").notNull(),
    /** Input token info stored as JSONB: { address, symbol?, decimals, amount } */
    tokenIn: jsonb("token_in").notNull(),
    /** Output token info stored as JSONB: { address, symbol?, decimals, amount } */
    tokenOut: jsonb("token_out").notNull(),
    /** Pool/pair address where the swap occurred */
    poolAddress: text("pool_address").notNull(),
    /** Row creation timestamp */
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // For fetching recent trades by chain (dashboard feed)
    index("trades_chain_timestamp_idx").on(table.chain, table.timestamp),
    // For filtering by DEX
    index("trades_dex_idx").on(table.dex),
    // For deduplication
    index("trades_tx_hash_idx").on(table.txHash),
    // For querying trades by pool
    index("trades_pool_address_idx").on(table.poolAddress),
    // For querying trades by maker wallet
    index("trades_maker_idx").on(table.maker),
  ],
);
