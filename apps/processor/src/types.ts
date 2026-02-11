/**
 * Type re-exports from @trade-monitor/shared.
 *
 * This module centralizes all shared type imports so that other modules
 * within the processor app can import from a single local path instead of
 * reaching into the shared package directly. This also makes it easy to
 * add processor-specific type extensions in the future.
 */

export type {
  UnifiedTrade,
  TokenAmount,
  ChainId,
  TradeType,
  OHLCVCandle,
  CandleInterval,
} from "@trade-monitor/shared";

export type {
  ChainConfig,
} from "@trade-monitor/shared";

export {
  classifyTradeType,
  isBaseOrStable,
  isQuoteToken,
  isStablecoin,
  isNativeToken,
  SWAP_TOPICS,
  ALL_SWAP_TOPICS,
  BASE_FACTORIES,
  BALANCER_VAULT,
  BASE_WETH,
  DEX_PROGRAMS,
  PROGRAM_TO_DEX,
  ALL_DEX_PROGRAM_IDS,
  SPL_TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  WSOL_MINT,
  JUPITER_SWAP_EVENT_DISCRIMINATOR,
  STABLECOINS,
  NATIVE_TOKENS,
  getBaseConfig,
  getSolanaConfig,
  getChainConfig,
} from "@trade-monitor/shared";
