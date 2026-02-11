/**
 * Chain configuration — RPC endpoints, chain metadata, and block explorer URLs.
 *
 * RPC URLs are loaded from environment variables with fallbacks to the
 * provided QuickNode endpoints. In production, set these via .env files.
 */

export interface ChainConfig {
  /** Chain identifier used throughout the system */
  id: string;
  /** Human-readable chain name */
  name: string;
  /** HTTP RPC endpoint URL */
  rpcUrl: string;
  /** WebSocket RPC endpoint URL (for subscriptions) */
  wsUrl: string;
  /** Block explorer base URL for linking transactions */
  explorerUrl: string;
  /** Average block time in milliseconds (used for polling intervals) */
  blockTimeMs: number;
}

/** Public fallback RPC — rate-limited, use your own for production */
const BASE_PUBLIC_RPC = "https://mainnet.base.org";

/** Get chain config for Base */
export function getBaseConfig(): ChainConfig {
  const rpcUrl = process.env.BASE_RPC_URL ?? BASE_PUBLIC_RPC;
  if (!process.env.BASE_RPC_URL) {
    console.warn(
      "BASE_RPC_URL not set — using public RPC (rate-limited). " +
      "Set BASE_RPC_URL for production use (e.g. QuickNode, Alchemy, or Infura)."
    );
  }
  // Derive WebSocket URL from HTTP URL if not explicitly set
  const wsUrl =
    process.env.BASE_WS_URL ?? rpcUrl.replace("https://", "wss://");

  return {
    id: "base",
    name: "Base",
    rpcUrl,
    wsUrl,
    explorerUrl: "https://basescan.org",
    blockTimeMs: 2000, // Base has ~2 second block times
  };
}

/** Public fallback RPC — rate-limited, use your own for production */
const SOLANA_PUBLIC_RPC = "https://api.mainnet-beta.solana.com";

/** Get chain config for Solana */
export function getSolanaConfig(): ChainConfig {
  const rpcUrl = process.env.SOLANA_RPC_URL ?? SOLANA_PUBLIC_RPC;
  if (!process.env.SOLANA_RPC_URL) {
    console.warn(
      "SOLANA_RPC_URL not set — using public RPC (rate-limited). " +
      "Set SOLANA_RPC_URL for production use (e.g. QuickNode, Helius, or Triton)."
    );
  }
  const wsUrl =
    process.env.SOLANA_WS_URL ?? rpcUrl.replace("https://", "wss://");

  return {
    id: "solana",
    name: "Solana",
    rpcUrl,
    wsUrl,
    explorerUrl: "https://solscan.io",
    blockTimeMs: 400, // Solana has ~400ms slot times
  };
}

/** Get all supported chain configs */
export function getAllChains(): ChainConfig[] {
  return [getBaseConfig(), getSolanaConfig()];
}

/** Get chain config by id */
export function getChainConfig(chainId: string): ChainConfig {
  switch (chainId) {
    case "base":
      return getBaseConfig();
    case "solana":
      return getSolanaConfig();
    default:
      throw new Error(`Unknown chain: ${chainId}`);
  }
}
