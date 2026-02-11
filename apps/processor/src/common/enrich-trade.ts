/**
 * Trade enrichment — attaches token symbols to a UnifiedTrade using
 * the TokenMetadataCache. Called in the orchestrator between subscriber
 * and publisher so trades arrive at Redis/Postgres with symbols attached.
 */

import type { UnifiedTrade } from "../types";
import type { TokenMetadataCache } from "./token-metadata-cache";

/**
 * Enrich a trade with token symbols for both tokenIn and tokenOut.
 *
 * Looks up both tokens concurrently via Promise.all. If a symbol is already
 * present on the trade, it is preserved. Maps null → undefined to match
 * the TokenAmount type contract (symbol?: string).
 *
 * @param trade - The decoded trade without symbols
 * @param cache - The token metadata cache instance
 * @returns A new trade object with symbols attached
 */
export async function enrichTradeWithSymbols(
  trade: UnifiedTrade,
  cache: TokenMetadataCache,
): Promise<UnifiedTrade> {
  // Skip if both symbols already present
  if (trade.tokenIn.symbol && trade.tokenOut.symbol) {
    return trade;
  }

  const [symbolIn, symbolOut] = await Promise.all([
    trade.tokenIn.symbol
      ? Promise.resolve(trade.tokenIn.symbol)
      : cache.getSymbol(trade.chain, trade.tokenIn.address),
    trade.tokenOut.symbol
      ? Promise.resolve(trade.tokenOut.symbol)
      : cache.getSymbol(trade.chain, trade.tokenOut.address),
  ]);

  return {
    ...trade,
    tokenIn: {
      ...trade.tokenIn,
      symbol: symbolIn ?? undefined,
    },
    tokenOut: {
      ...trade.tokenOut,
      symbol: symbolOut ?? undefined,
    },
  };
}
