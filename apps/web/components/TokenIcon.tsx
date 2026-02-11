/**
 * Token display helper component.
 *
 * Renders a token's identity in a compact format suitable for table cells.
 * If a human-readable symbol is available (e.g., "USDC", "WETH"), it is
 * displayed prominently with the truncated address as secondary text.
 * If no symbol is available, only the truncated address is shown.
 *
 * Address truncation shows first 6 + last 4 characters:
 * "0x1234567890abcdef12345678" → "0x1234...5678"
 */
"use client";

import { formatAddress } from "@/lib/utils";

/**
 * Props for the TokenIcon component.
 */
interface TokenIconProps {
  /** Full token contract/mint address */
  address: string;
  /** Human-readable token symbol, if known (e.g., "USDC") */
  symbol?: string;
}

/**
 * TokenIcon component — displays a token with optional symbol and truncated address.
 *
 * @param props - Token address and optional symbol
 *
 * @example
 * <TokenIcon address="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" symbol="USDC" />
 * // Renders: "USDC" (bold) with "0x8335...2913" below
 *
 * <TokenIcon address="0xabcdef1234567890abcdef1234567890abcdef12" />
 * // Renders: "0xabcd...ef12" (no symbol)
 */
export function TokenIcon({ address, symbol }: TokenIconProps) {
  const truncated = formatAddress(address);

  if (symbol) {
    return (
      <div className="flex flex-col">
        <span className="font-medium text-text text-sm">{symbol}</span>
        <span className="text-text-secondary text-xs font-mono">
          {truncated}
        </span>
      </div>
    );
  }

  return (
    <span className="text-text font-mono text-xs">{truncated}</span>
  );
}
