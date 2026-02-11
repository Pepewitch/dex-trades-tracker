/**
 * CLI entrypoint for the transaction processor.
 *
 * Usage:
 *   bun run src/run.ts --chain=base     # Start Base chain processor
 *   bun run src/run.ts --chain=solana   # Start Solana chain processor
 *
 * This script parses the --chain argument from the command line and starts
 * the appropriate chain processor. Each processor connects to its chain's
 * RPC endpoint, subscribes to swap events, decodes them into UnifiedTrade
 * objects, and publishes them to Redis and PostgreSQL.
 *
 * Environment variables (optional):
 * - REDIS_URL: Redis connection URL (default: redis://localhost:6379)
 * - DATABASE_URL: PostgreSQL connection URL (default: postgres://dev:dev@localhost:5432/trade_monitor)
 * - BASE_RPC_URL: Base chain HTTP RPC URL
 * - BASE_WS_URL: Base chain WebSocket RPC URL
 * - SOLANA_RPC_URL: Solana HTTP RPC URL
 * - SOLANA_WS_URL: Solana WebSocket RPC URL
 */

import { startBaseProcessor } from "./base/index";
import { startSolanaProcessor } from "./solana/index";

// Parse the --chain argument from command line
const chainArg = process.argv.find((a) => a.startsWith("--chain="));
const chain = chainArg?.split("=")[1];

if (!chain) {
  console.error("Usage: bun run src/run.ts --chain=<base|solana>");
  console.error("  --chain=base     Start Base chain processor");
  console.error("  --chain=solana   Start Solana chain processor");
  process.exit(1);
}

// Validate the chain argument
if (chain !== "base" && chain !== "solana") {
  console.error(`Unknown chain: ${chain}`);
  console.error("Supported chains: base, solana");
  process.exit(1);
}

// Start the appropriate processor
console.log(`Starting ${chain} chain processor...`);

async function main() {
  try {
    if (chain === "base") {
      await startBaseProcessor();
    } else if (chain === "solana") {
      await startSolanaProcessor();
    }
  } catch (error) {
    console.error(`Fatal error in ${chain} processor:`, error);
    process.exit(1);
  }
}

main();
