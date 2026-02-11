/**
 * Shared USD pricing logic for trades.
 *
 * Centralizes the duplicated price computation that was previously
 * inlined in candle-builder.ts, useTradeStore.ts, and TradeTable.tsx.
 *
 * Given a trade and a map of chain → native USD prices, returns the
 * USD-denominated price and volume for the non-quote token, or a
 * skip reason if the trade cannot be priced.
 */

import { isStablecoin, isNativeToken } from "../constants/stablecoins.js";

// ----- Types -----

/** Minimal token info needed for pricing */
export interface PricingTokenAmount {
  address: string;
  decimals: number;
  amount: string;
  symbol?: string;
}

/** Minimal trade info needed for pricing */
export interface PricingTrade {
  chain: string;
  tokenIn: PricingTokenAmount;
  tokenOut: PricingTokenAmount;
}

/** Successful price computation */
export interface PriceOk {
  status: "ok";
  data: {
    /** The non-quote token address (the token being priced) */
    tokenAddress: string;
    /** USD price per unit of the token */
    priceUsd: number;
    /** USD volume of the trade */
    volumeUsd: number;
  };
  /** Updated native USD price if this trade involved a stablecoin↔native swap */
  nativeUsdPrice?: number;
}

/** Trade was skipped (cannot determine price) */
export interface PriceSkipped {
  status: "skipped";
  reason: string;
}

export type PriceOutcome = PriceOk | PriceSkipped;

// ----- Main function -----

/**
 * Compute the USD price and volume for a trade.
 *
 * Handles 8 classification cases:
 * 1a. stablecoin → native (USDC → WETH): derives native/USD price
 * 1b. native → stablecoin (WETH → USDC): derives native/USD price
 * 2.  stablecoin → token: price already in USD
 * 3.  token → stablecoin: price already in USD
 * 4.  native → token: price via native/USD
 * 5.  token → native: price via native/USD
 * 6.  token → token / other: skip
 *
 * @param trade - The trade to price
 * @param nativePrices - Map of chain → native token USD price
 * @returns PriceOutcome with either pricing data or skip reason
 */
export function computeUsdPrice(
  trade: PricingTrade,
  nativePrices: Record<string, number>,
): PriceOutcome {
  const { chain } = trade;
  const inIsStable = isStablecoin(chain, trade.tokenIn.address);
  const outIsStable = isStablecoin(chain, trade.tokenOut.address);
  const inIsNative = isNativeToken(chain, trade.tokenIn.address);
  const outIsNative = isNativeToken(chain, trade.tokenOut.address);

  const amtIn =
    Number(trade.tokenIn.amount) / 10 ** trade.tokenIn.decimals;
  const amtOut =
    Number(trade.tokenOut.amount) / 10 ** trade.tokenOut.decimals;

  if (amtIn === 0 || amtOut === 0) {
    return { status: "skipped", reason: "zero amount" };
  }

  let tokenAddress: string;
  let price: number;
  let volume: number;
  let nativeUsdPrice: number | undefined;

  if (inIsStable && outIsNative) {
    // Case 1a: stablecoin → native (e.g. USDC → WETH)
    const nativePrice = amtIn / amtOut;
    nativeUsdPrice = nativePrice;
    tokenAddress = trade.tokenOut.address;
    price = nativePrice;
    volume = amtIn;
  } else if (inIsNative && outIsStable) {
    // Case 1b: native → stablecoin (e.g. WETH → USDC)
    const nativePrice = amtOut / amtIn;
    nativeUsdPrice = nativePrice;
    tokenAddress = trade.tokenIn.address;
    price = nativePrice;
    volume = amtOut;
  } else if (inIsStable && !outIsStable && !outIsNative) {
    // Case 2: stablecoin → token (already USD-denominated)
    tokenAddress = trade.tokenOut.address;
    price = amtIn / amtOut;
    volume = amtIn;
  } else if (outIsStable && !inIsStable && !inIsNative) {
    // Case 3: token → stablecoin (sell, already USD-denominated)
    tokenAddress = trade.tokenIn.address;
    price = amtOut / amtIn;
    volume = amtOut;
  } else if (inIsNative && !outIsStable && !outIsNative) {
    // Case 4: native → token (multiply through native/USD)
    const nativeUsd = nativePrices[chain];
    if (nativeUsd === undefined) {
      return { status: "skipped", reason: `no native USD price for chain ${chain}` };
    }
    tokenAddress = trade.tokenOut.address;
    price = (amtIn / amtOut) * nativeUsd;
    volume = amtIn * nativeUsd;
  } else if (outIsNative && !inIsStable && !inIsNative) {
    // Case 5: token → native (sell, multiply through native/USD)
    const nativeUsd = nativePrices[chain];
    if (nativeUsd === undefined) {
      return { status: "skipped", reason: `no native USD price for chain ${chain}` };
    }
    tokenAddress = trade.tokenIn.address;
    price = (amtOut / amtIn) * nativeUsd;
    volume = amtOut * nativeUsd;
  } else {
    // Case 6: token → token, stable → stable, or other unhandled
    return { status: "skipped", reason: "no quote token in trade" };
  }

  if (!isFinite(price) || price <= 0) {
    return { status: "skipped", reason: `invalid price: ${price}` };
  }

  return {
    status: "ok",
    data: { tokenAddress, priceUsd: price, volumeUsd: volume },
    nativeUsdPrice,
  };
}
