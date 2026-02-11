/**
 * Formatting and utility helpers for the DEX Trade Monitor dashboard.
 *
 * These pure functions handle common display transformations:
 * - Address truncation for wallet/token addresses
 * - Amount formatting (raw base units -> human-readable decimals)
 * - Relative time formatting ("2s ago", "5m ago")
 * - Block explorer URL generation per chain
 *
 * All functions are side-effect-free and safe to call from any context.
 */

/**
 * Truncate a blockchain address for display.
 * Shows the first 6 and last 4 characters with ellipsis in between.
 *
 * @param addr - Full address string (e.g., "0x1234567890abcdef1234567890abcdef12345678")
 * @returns Truncated address (e.g., "0x1234...5678")
 *
 * @example
 * formatAddress("0x1234567890abcdef1234567890abcdef12345678")
 * // => "0x1234...5678"
 */
export function formatAddress(addr: string): string {
  if (!addr || addr.length <= 10) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

/**
 * Convert a raw token amount (in base units) to a human-readable decimal string.
 * Uses the token's decimal count to shift the decimal point appropriately.
 *
 * @param amount - Raw amount as a string (e.g., "1000000" for 1 USDC)
 * @param decimals - Number of decimal places for the token (e.g., 6 for USDC)
 * @returns Formatted amount string with up to 6 significant decimal places
 *
 * @example
 * formatAmount("1000000", 6)  // => "1"
 * formatAmount("1500000000000000000", 18)  // => "1.5"
 */
export function formatAmount(amount: string, decimals: number): string {
  if (!amount) return "0";

  try {
    // Convert from base units by dividing by 10^decimals
    const value = Number(amount) / Math.pow(10, decimals);

    // For very small values, use exponential notation
    if (value > 0 && value < 0.000001) {
      return value.toExponential(2);
    }

    // For normal values, format with appropriate decimal places
    // Remove trailing zeros for cleaner display
    if (value >= 1_000_000) {
      return `${(value / 1_000_000).toFixed(2)}M`;
    }
    if (value >= 1_000) {
      return `${(value / 1_000).toFixed(2)}K`;
    }

    return value.toLocaleString("en-US", {
      maximumFractionDigits: 6,
      minimumFractionDigits: 0,
    });
  } catch {
    return amount;
  }
}

/**
 * Format a Unix timestamp (in milliseconds) as a relative time string.
 * Outputs human-friendly durations like "2s ago", "5m ago", "1h ago".
 *
 * @param timestamp - Unix timestamp in milliseconds
 * @returns Relative time string (e.g., "2s ago", "5m ago", "2h ago", "3d ago")
 *
 * @example
 * formatTimeAgo(Date.now() - 5000)  // => "5s ago"
 * formatTimeAgo(Date.now() - 120000) // => "2m ago"
 */
export function formatTimeAgo(timestamp: number): string {
  const now = Date.now();
  const diffMs = now - timestamp;

  // Guard against future timestamps
  if (diffMs < 0) return "just now";

  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 60) return `${seconds}s ago`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * Format a USD price for display.
 * Handles a wide range from sub-penny tokens to large-cap assets.
 */
export function formatPriceUsd(price: number): string {
  if (price >= 1_000) return `$${(price / 1_000).toFixed(2)}K`;
  if (price >= 1) return `$${price.toFixed(2)}`;
  if (price >= 0.0001) return `$${price.toFixed(6)}`;
  return `$${price.toExponential(2)}`;
}

/**
 * Format a USD volume for display.
 */
export function formatVolume(vol: number): string {
  if (vol >= 1_000_000) return `$${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `$${(vol / 1_000).toFixed(1)}K`;
  return `$${vol.toFixed(0)}`;
}

/**
 * Generate a block explorer URL for a given transaction hash on a specific chain.
 *
 * Supported chains:
 * - "solana" -> Solscan (https://solscan.io/tx/...)
 * - "base" -> BaseScan (https://basescan.org/tx/...)
 *
 * @param chain - Chain identifier ("solana" | "base")
 * @param txHash - Transaction hash
 * @returns Full block explorer URL for the transaction
 *
 * @example
 * getExplorerUrl("base", "0xabc123")
 * // => "https://basescan.org/tx/0xabc123"
 */
export function getExplorerUrl(chain: string, txHash: string): string {
  switch (chain) {
    case "solana":
      return `https://solscan.io/tx/${txHash}`;
    case "base":
      return `https://basescan.org/tx/${txHash}`;
    default:
      return `#`;
  }
}
