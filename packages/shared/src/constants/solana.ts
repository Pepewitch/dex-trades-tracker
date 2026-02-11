/**
 * Solana DEX program IDs and instruction discriminators.
 *
 * The parser uses preTokenBalances/postTokenBalances diffs as the universal
 * method to extract swap amounts — this works for ALL DEXes regardless of
 * their instruction encoding. Program IDs are used only to identify which
 * DEX executed the swap.
 *
 * To add a new Solana DEX:
 * 1. Add its program ID(s) to DEX_PROGRAMS
 * 2. Add it to PROGRAM_TO_DEX mapping
 * 3. Balance-diff parsing handles amounts automatically
 */

/** Program IDs for each supported Solana DEX */
export const DEX_PROGRAMS = {
  // Jupiter V6 aggregator — wraps inner DEX calls
  JUPITER_V6: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",

  // Raydium AMM variants
  RAYDIUM_AMM_V4: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
  RAYDIUM_CLMM: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
  RAYDIUM_CPMM: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",

  // Orca Whirlpool (concentrated liquidity)
  ORCA_WHIRLPOOL: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",

  // Meteora pools
  METEORA_DLMM: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo",
  METEORA_DYNAMIC: "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB",

  // PumpFun bonding curve (token launch phase)
  PUMPFUN_BONDING: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
  // PumpSwap AMM (post-graduation constant product)
  PUMPSWAP_AMM: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
} as const;

/** Reverse mapping: program ID → human-readable DEX name */
export const PROGRAM_TO_DEX: Record<string, string> = {
  [DEX_PROGRAMS.JUPITER_V6]: "jupiter",
  [DEX_PROGRAMS.RAYDIUM_AMM_V4]: "raydium_amm_v4",
  [DEX_PROGRAMS.RAYDIUM_CLMM]: "raydium_clmm",
  [DEX_PROGRAMS.RAYDIUM_CPMM]: "raydium_cpmm",
  [DEX_PROGRAMS.ORCA_WHIRLPOOL]: "orca_whirlpool",
  [DEX_PROGRAMS.METEORA_DLMM]: "meteora_dlmm",
  [DEX_PROGRAMS.METEORA_DYNAMIC]: "meteora_dynamic",
  [DEX_PROGRAMS.PUMPFUN_BONDING]: "pumpfun",
  [DEX_PROGRAMS.PUMPSWAP_AMM]: "pumpswap",
};

/** All DEX program IDs as an array (for subscription filters) */
export const ALL_DEX_PROGRAM_IDS = Object.values(DEX_PROGRAMS);

// --- SPL Token Program IDs ---

export const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

// --- Well-known token mints ---

/** Wrapped SOL mint address */
export const WSOL_MINT = "So11111111111111111111111111111111111111112";

// --- Jupiter SwapEvent discriminator ---
// Computed as SHA256("event:SwapEvent")[0..8]
// Used to parse Jupiter swap events from transaction logs

export const JUPITER_SWAP_EVENT_DISCRIMINATOR = new Uint8Array([
  0x40, 0xc6, 0xcd, 0xe8, 0x26, 0x08, 0x71, 0xe2,
]);
