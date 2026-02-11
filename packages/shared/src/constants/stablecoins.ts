/**
 * Stablecoin and native token address lists per chain.
 *
 * Used by the trade classifier to determine if a swap is a buy, sell, or swap:
 * - buy  = native/stable → other token
 * - sell = other token → native/stable
 * - swap = token → token (neither side is native/stable)
 *
 * To add stablecoins for a new chain, add a new entry to each map.
 * Addresses should be lowercase for EVM chains for consistent comparison.
 */

/** Stablecoin addresses per chain (lowercase for EVM, original case for Solana) */
export const STABLECOINS: Record<string, string[]> = {
  base: [
    "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // USDC (native)
    "0x50c5725949a6f0c72e6c4a641f24049a917db0cb", // DAI
    "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca", // USDbC (bridged USDC)
    "0x4a3a6dd60a34bb2aba60d73b4c88315e9ceb6a3d", // MIM
    "0xb79dd08ea68a908a97220c76d19a6aa9cbde4376", // USD+
  ],
  solana: [
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
    "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA",  // USDS
    "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
  ],
};

/**
 * Native/wrapped native token addresses per chain.
 * These are treated the same as stablecoins for buy/sell classification
 * (swapping native for a token = buy, swapping token for native = sell).
 */
export const NATIVE_TOKENS: Record<string, string[]> = {
  base: [
    "0x4200000000000000000000000000000000000006", // WETH
  ],
  solana: [
    "So11111111111111111111111111111111111111112", // WSOL
  ],
};

/**
 * Check if a token address is a "quote token" — a stablecoin or wrapped native.
 * Quote tokens are the denominator side of a trading pair (e.g. USDC, WETH, WSOL).
 * Used by the trade type classifier.
 *
 * @param chain - Chain identifier (e.g. "base", "solana")
 * @param address - Token address to check
 * @returns true if the token is a stablecoin or native/wrapped-native token
 */
export function isQuoteToken(chain: string, address: string): boolean {
  // Normalize to lowercase for EVM chains (Solana addresses are case-sensitive)
  const normalized = chain === "solana" ? address : address.toLowerCase();
  const stables = STABLECOINS[chain] ?? [];
  const natives = NATIVE_TOKENS[chain] ?? [];
  return stables.includes(normalized) || natives.includes(normalized);
}

/** @deprecated Use isQuoteToken instead */
export const isBaseOrStable = isQuoteToken;

/**
 * Check if a token address is a stablecoin (USDC, DAI, etc.) on the given chain.
 */
export function isStablecoin(chain: string, address: string): boolean {
  const normalized = chain === "solana" ? address : address.toLowerCase();
  const stables = STABLECOINS[chain] ?? [];
  return stables.includes(normalized);
}

/**
 * Check if a token address is a native/wrapped-native token (WETH, WSOL, etc.) on the given chain.
 */
export function isNativeToken(chain: string, address: string): boolean {
  const normalized = chain === "solana" ? address : address.toLowerCase();
  const natives = NATIVE_TOKENS[chain] ?? [];
  return natives.includes(normalized);
}

/**
 * Classify a trade as buy, sell, or swap based on the tokens involved.
 *
 * @param chain - Chain identifier
 * @param tokenInAddress - Address of the token being spent
 * @param tokenOutAddress - Address of the token being received
 * @returns "buy" | "sell" | "swap"
 */
export function classifyTradeType(
  chain: string,
  tokenInAddress: string,
  tokenOutAddress: string,
): "buy" | "sell" | "swap" {
  const inIsBase = isQuoteToken(chain, tokenInAddress);
  const outIsBase = isQuoteToken(chain, tokenOutAddress);

  if (inIsBase && !outIsBase) return "buy";   // spending native/stable to get a token
  if (!inIsBase && outIsBase) return "sell";   // selling a token for native/stable
  return "swap";                               // token-to-token or stable-to-stable
}
