/**
 * EVM DEX swap event topic hashes and factory addresses.
 *
 * Key insight: most DEXes are Uniswap V2 or V3 forks with identical event
 * signatures. Only 3 topic hashes cover ALL supported DEXes:
 * - V2 topic: Uniswap V2, SushiSwap, PancakeSwap V2, Aerodrome AMM
 * - V3 topic: Uniswap V3, PancakeSwap V3, Aerodrome SlipStream
 * - Balancer topic: Balancer V2 Vault
 *
 * To add a new V2/V3 fork DEX, just add its factory address to the
 * CHAIN_FACTORIES map — no code changes needed.
 */

// --- Swap Event Topic Hashes (keccak256 of the event signature) ---

export const SWAP_TOPICS = {
  /**
   * Uniswap V2-style: Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)
   * Covers: Uniswap V2, SushiSwap, PancakeSwap V2, Aerodrome AMM
   */
  V2: "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822",

  /**
   * Uniswap V3-style: Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)
   * Covers: Uniswap V3, PancakeSwap V3, Aerodrome SlipStream
   */
  V3: "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",

  /**
   * Balancer V2: Swap(bytes32 indexed poolId, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut)
   * Covers: Balancer V2 Vault (single contract for all pools)
   */
  BALANCER: "0x2170c741c41531aec20e7c107c24eecfdd15e69c9bb0a8dd37b1840b9e0b207b",
} as const;

/** Array of all swap topics for use in eth_subscribe / eth_getLogs filters */
export const ALL_SWAP_TOPICS = [SWAP_TOPICS.V2, SWAP_TOPICS.V3, SWAP_TOPICS.BALANCER] as const;

// --- Factory → DEX Name mapping per chain ---
// When a swap log is received, we call factory() on the emitting pool/pair
// contract and match the result against this map to identify the DEX.

export interface FactoryConfig {
  [factoryAddress: string]: string; // factory address (checksummed) → dex name
}

/** Factory addresses on Base chain */
export const BASE_FACTORIES: FactoryConfig = {
  // Uniswap V2
  "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6": "uniswap_v2",
  // Uniswap V3
  "0x33128a8fC17869897dcE68Ed026d694621f6FDfD": "uniswap_v3",
  // SushiSwap V2
  "0x71524B4f93c58fcbF659783284E38825f0622859": "sushiswap_v2",
  // PancakeSwap V2
  "0x02a84c1b3BBD7401a5f7fa98a384EBC70bB5749E": "pancakeswap_v2",
  // PancakeSwap V3
  "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865": "pancakeswap_v3",
  // Aerodrome AMM (V2-style constant product pools)
  "0x420DD381b31aEf6683db6B902084cB0FFECe40Da": "aerodrome_amm",
  // Aerodrome SlipStream (V3-style concentrated liquidity)
  "0xeC8E5342B19977B4eF8892e02D8DAEcfa1315831": "aerodrome_slipstream",
};

/** Balancer V2 Vault address (same on all EVM chains) */
export const BALANCER_VAULT = "0xBA12222222228d8Ba445958a75a0704d566BF2C8";

// --- Well-known token addresses on Base ---

/** Wrapped ETH on Base */
export const BASE_WETH = "0x4200000000000000000000000000000000000006";
