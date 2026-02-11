/**
 * Represents a single token side of a swap (the token going in or coming out).
 */
export interface TokenAmount {
  /** Token contract/mint address */
  address: string;
  /** Human-readable symbol if known (e.g. "USDC", "WETH") */
  symbol?: string;
  /** Token decimals for amount conversion */
  decimals: number;
  /** Raw amount as string to avoid floating-point precision loss (in base units) */
  amount: string;
}

/**
 * Unified trade representation that normalizes swaps from both EVM and Solana
 * chains into a single format. This is the canonical type used across the
 * entire system: processor → Redis → backend → frontend.
 */
export interface UnifiedTrade {
  /** Unique trade identifier (uuid v4) */
  id: string;
  /** Which blockchain the trade occurred on */
  chain: string;
  /** Which DEX executed the swap (e.g. "uniswap_v2", "jupiter", "raydium_amm_v4") */
  dex: string;
  /**
   * Trade classification:
   * - "buy"  = swapping native/stablecoin → other token
   * - "sell" = swapping other token → native/stablecoin
   * - "swap" = token-to-token (neither side is native/stablecoin)
   */
  type: "buy" | "sell" | "swap";
  /** Transaction hash */
  txHash: string;
  /** Block number (slot for Solana) */
  blockNumber: number;
  /** Unix timestamp in milliseconds */
  timestamp: number;
  /** Wallet address that initiated the swap */
  maker: string;
  /** The token being spent */
  tokenIn: TokenAmount;
  /** The token being received */
  tokenOut: TokenAmount;
  /** Pool/pair contract address where the swap occurred */
  poolAddress: string;
}

/** Supported chain identifiers */
export type ChainId = "solana" | "base";

/** All possible trade types */
export type TradeType = UnifiedTrade["type"];
