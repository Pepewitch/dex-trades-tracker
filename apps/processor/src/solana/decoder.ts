/**
 * Solana DEX swap decoder.
 *
 * Decodes parsed Solana transactions into UnifiedTrade objects using a
 * universal balance-diff approach that works for ALL DEXes:
 *
 * 1. Compare preTokenBalances vs postTokenBalances for the signer
 * 2. Negative delta = tokenIn (user spent this token)
 * 3. Positive delta = tokenOut (user received this token)
 * 4. Also handle SOL via preBalances[0] vs postBalances[0] minus fee
 *
 * **Jupiter double-counting prevention:**
 * Jupiter is an aggregator that routes swaps through other DEXes. If we
 * process both Jupiter's top-level swap AND the inner DEX swaps, we'd
 * double-count the volume. The strategy:
 * - If Jupiter program is in the outer instructions, treat the entire
 *   transaction as a Jupiter swap (skip inner DEX attribution)
 * - If Jupiter is NOT present, identify the DEX from instruction programIds
 *
 * **DEX identification:**
 * Each Solana DEX has a unique program ID. We match instruction programIds
 * against the PROGRAM_TO_DEX map from shared constants to determine which
 * DEX executed the swap.
 */

import type { UnifiedTrade, TokenAmount } from "../types";
import {
  DEX_PROGRAMS,
  PROGRAM_TO_DEX,
  WSOL_MINT,
  classifyTradeType,
} from "../types";

// ----- Types for Solana parsed transaction data -----

/**
 * Represents a token balance entry from a Solana parsed transaction.
 * These appear in meta.preTokenBalances and meta.postTokenBalances.
 */
export interface TokenBalanceEntry {
  /** Index into the transaction's account keys array */
  accountIndex: number;
  /** Token mint address */
  mint: string;
  /** The token account owner (wallet address) */
  owner: string;
  /** Token balance info */
  uiTokenAmount: {
    /** Balance as a string (includes decimals) */
    uiAmountString: string;
    /** Raw amount as string (no decimals applied) */
    amount: string;
    /** Number of decimals for this token */
    decimals: number;
  };
}

/**
 * Represents an instruction in a Solana transaction.
 */
export interface TransactionInstruction {
  /** The program that will process this instruction */
  programId: string;
  /** Account keys involved in this instruction */
  accounts?: string[];
  /** Instruction data (base58 encoded) */
  data?: string;
}

/**
 * Represents an inner instruction group (CPI calls).
 */
export interface InnerInstruction {
  /** Index of the outer instruction that triggered these inner instructions */
  index: number;
  /** The inner instructions themselves */
  instructions: TransactionInstruction[];
}

/**
 * Minimal type for a Solana parsed transaction, containing only the fields
 * we need for swap decoding. This is a subset of the full ParsedTransactionWithMeta.
 */
export interface ParsedTransaction {
  /** Transaction message containing account keys and instructions */
  transaction: {
    message: {
      /** All account keys involved in the transaction */
      accountKeys: Array<{ pubkey: string } | string>;
      /** Top-level instructions */
      instructions: TransactionInstruction[];
    };
  };
  /** Transaction metadata including balances and inner instructions */
  meta: {
    /** Token balances BEFORE the transaction executed */
    preTokenBalances: TokenBalanceEntry[];
    /** Token balances AFTER the transaction executed */
    postTokenBalances: TokenBalanceEntry[];
    /** SOL (lamport) balances BEFORE for each account (by index) */
    preBalances: number[];
    /** SOL (lamport) balances AFTER for each account (by index) */
    postBalances: number[];
    /** Transaction fee in lamports */
    fee: number;
    /** Inner instructions (CPI calls made by programs) */
    innerInstructions: InnerInstruction[];
    /** Error info (null if successful) */
    err: any;
  };
  /** Slot (block) number */
  slot: number;
  /** Block time as Unix timestamp in seconds (may be null) */
  blockTime: number | null;
}

/**
 * Represents a balance change (delta) for a single token.
 * Computed by comparing pre and post balances.
 */
interface BalanceDelta {
  /** Token mint address (or "SOL" for native SOL) */
  mint: string;
  /** Change in raw amount (negative = spent, positive = received) */
  delta: bigint;
  /** Token decimals */
  decimals: number;
}

// ----- Helper: Generate a UUID v4 -----

function generateId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ----- Main decoder function -----

/**
 * Decode a Solana parsed transaction into a UnifiedTrade.
 *
 * Strategy:
 * 1. Identify the signer (first account key = fee payer)
 * 2. Check if Jupiter is in the outer instructions (for double-counting prevention)
 * 3. Extract balance diffs for the signer
 * 4. Find the token that decreased (tokenIn) and increased (tokenOut)
 * 5. Identify the DEX from instruction programIds
 *
 * @param tx - The parsed transaction from getParsedTransaction()
 * @param signature - The transaction signature (hash)
 * @returns A UnifiedTrade if a swap was detected, or null otherwise
 */
export function decodeSolanaSwap(
  tx: ParsedTransaction,
  signature: string,
): UnifiedTrade | null {
  // Skip failed transactions
  if (tx.meta.err !== null && tx.meta.err !== undefined) {
    return null;
  }

  // Get the signer address (first account key = fee payer)
  const signerAddress = getSignerAddress(tx);
  if (!signerAddress) return null;

  // Identify which DEX(es) are involved
  const dex = identifyDex(tx);
  if (!dex) return null;

  // Extract balance changes for the signer
  const deltas = extractBalanceDeltas(tx, signerAddress);
  if (deltas.length < 2) {
    // A swap requires at least 2 token changes (one in, one out)
    return null;
  }

  // Find the token that decreased the most (tokenIn) and increased the most (tokenOut)
  const tokenIn = findLargestNegativeDelta(deltas);
  const tokenOut = findLargestPositiveDelta(deltas);

  if (!tokenIn || !tokenOut) return null;

  // Build the UnifiedTrade
  const tokenInAmount: TokenAmount = {
    address: tokenIn.mint,
    decimals: tokenIn.decimals,
    // Store as absolute value (positive string)
    amount: (tokenIn.delta < 0n ? -tokenIn.delta : tokenIn.delta).toString(),
  };

  const tokenOutAmount: TokenAmount = {
    address: tokenOut.mint,
    decimals: tokenOut.decimals,
    amount: tokenOut.delta.toString(),
  };

  // Classify as buy/sell/swap
  const type = classifyTradeType(
    "solana",
    tokenInAmount.address,
    tokenOutAmount.address,
  );

  // Use the first pool-like account as poolAddress, or the DEX program ID
  const poolAddress = findPoolAddress(tx, dex) ?? dex;

  return {
    id: generateId(),
    chain: "solana",
    dex,
    type,
    txHash: signature,
    blockNumber: tx.slot,
    timestamp: tx.blockTime ? tx.blockTime * 1000 : Date.now(),
    maker: signerAddress,
    tokenIn: tokenInAmount,
    tokenOut: tokenOutAmount,
    poolAddress,
  };
}

// ----- Helper functions -----

/**
 * Extract the signer (fee payer) address from a parsed transaction.
 * The signer is always the first account key.
 */
export function getSignerAddress(tx: ParsedTransaction): string | null {
  const keys = tx.transaction.message.accountKeys;
  if (!keys || keys.length === 0) return null;

  const firstKey = keys[0];
  if (typeof firstKey === "string") return firstKey;
  if (firstKey && typeof firstKey === "object" && "pubkey" in firstKey) {
    return firstKey.pubkey;
  }
  return null;
}

/**
 * Identify the DEX that executed the swap.
 *
 * **Jupiter double-counting prevention:**
 * If Jupiter is in the outer instructions, we attribute the entire swap to
 * Jupiter and ignore inner DEX programs. This prevents counting the same
 * swap twice (once as Jupiter, once as the underlying DEX).
 *
 * If Jupiter is NOT present, we look at all instruction programIds and match
 * against PROGRAM_TO_DEX.
 */
export function identifyDex(tx: ParsedTransaction): string | null {
  const instructions = tx.transaction.message.instructions;
  if (!instructions || instructions.length === 0) return null;

  // Collect all outer instruction program IDs
  const outerProgramIds = instructions.map((ix) => ix.programId);

  // Check if Jupiter is in the outer instructions
  const hasJupiter = outerProgramIds.includes(DEX_PROGRAMS.JUPITER_V6);
  if (hasJupiter) {
    return "jupiter";
  }

  // No Jupiter — find the first matching DEX program in outer instructions
  for (const programId of outerProgramIds) {
    const dex = PROGRAM_TO_DEX[programId];
    if (dex) return dex;
  }

  // Check inner instructions if no match in outer
  for (const innerGroup of tx.meta.innerInstructions ?? []) {
    for (const ix of innerGroup.instructions) {
      const dex = PROGRAM_TO_DEX[ix.programId];
      if (dex) return dex;
    }
  }

  return null;
}

/**
 * Extract all balance changes (deltas) for the signer from a transaction.
 *
 * Compares preTokenBalances vs postTokenBalances for the signer, plus
 * native SOL balance changes (preBalances[0] vs postBalances[0] minus fee).
 *
 * @param tx - The parsed transaction
 * @param signerAddress - The signer's wallet address
 * @returns Array of balance deltas (one per token that changed)
 */
export function extractBalanceDeltas(
  tx: ParsedTransaction,
  signerAddress: string,
): BalanceDelta[] {
  const deltas: BalanceDelta[] = [];

  // ----- SPL Token balance diffs -----

  // Build a map of pre-balances for the signer: mint → amount
  const preMap = new Map<string, bigint>();
  for (const entry of tx.meta.preTokenBalances) {
    if (entry.owner === signerAddress) {
      preMap.set(entry.mint, BigInt(entry.uiTokenAmount.amount));
    }
  }

  // Build a map of post-balances for the signer: mint → amount
  const postMap = new Map<string, bigint>();
  const decimalsMap = new Map<string, number>();
  for (const entry of tx.meta.postTokenBalances) {
    if (entry.owner === signerAddress) {
      postMap.set(entry.mint, BigInt(entry.uiTokenAmount.amount));
      decimalsMap.set(entry.mint, entry.uiTokenAmount.decimals);
    }
  }

  // Also capture decimals from pre-balances (in case a token only appears in pre)
  for (const entry of tx.meta.preTokenBalances) {
    if (entry.owner === signerAddress && !decimalsMap.has(entry.mint)) {
      decimalsMap.set(entry.mint, entry.uiTokenAmount.decimals);
    }
  }

  // Collect all unique mints
  const allMints = new Set([...preMap.keys(), ...postMap.keys()]);

  for (const mint of allMints) {
    const pre = preMap.get(mint) ?? 0n;
    const post = postMap.get(mint) ?? 0n;
    const delta = post - pre;

    // Only include non-zero deltas (tokens that actually changed)
    if (delta !== 0n) {
      deltas.push({
        mint,
        delta,
        decimals: decimalsMap.get(mint) ?? 0,
      });
    }
  }

  // ----- Native SOL balance diff -----
  // SOL doesn't appear in token balances — it uses the lamport balances array.
  // The signer is always account index 0.

  if (tx.meta.preBalances.length > 0 && tx.meta.postBalances.length > 0) {
    const preSol = BigInt(tx.meta.preBalances[0]);
    const postSol = BigInt(tx.meta.postBalances[0]);
    const fee = BigInt(tx.meta.fee);

    // Subtract the fee from the delta so we only count actual SOL spent/received
    // (not the transaction fee itself)
    const solDelta = postSol - preSol + fee;

    if (solDelta !== 0n) {
      deltas.push({
        mint: WSOL_MINT, // Use WSOL mint as canonical SOL identifier
        delta: solDelta,
        decimals: 9, // SOL has 9 decimals
      });
    }
  }

  return deltas;
}

/**
 * Find the largest negative delta (token the user spent the most of).
 * This is the tokenIn for the swap.
 */
function findLargestNegativeDelta(
  deltas: BalanceDelta[],
): BalanceDelta | null {
  let result: BalanceDelta | null = null;

  for (const d of deltas) {
    if (d.delta < 0n) {
      // More negative = larger spend
      if (!result || d.delta < result.delta) {
        result = d;
      }
    }
  }

  return result;
}

/**
 * Find the largest positive delta (token the user received the most of).
 * This is the tokenOut for the swap.
 */
function findLargestPositiveDelta(
  deltas: BalanceDelta[],
): BalanceDelta | null {
  let result: BalanceDelta | null = null;

  for (const d of deltas) {
    if (d.delta > 0n) {
      // More positive = larger receive
      if (!result || d.delta > result.delta) {
        result = d;
      }
    }
  }

  return result;
}

/**
 * Find a pool address from the transaction.
 * Heuristic: look for an account that isn't the signer and is used
 * by the DEX program. For simplicity, we use the DEX program ID itself
 * as a fallback.
 */
function findPoolAddress(tx: ParsedTransaction, dex: string): string | null {
  // For known DEXes, try to find the pool from instructions
  const instructions = tx.transaction.message.instructions;
  for (const ix of instructions) {
    const ixDex = PROGRAM_TO_DEX[ix.programId];
    if (ixDex === dex && ix.accounts && ix.accounts.length > 1) {
      // The second account is typically the pool/AMM account
      return ix.accounts[1];
    }
  }
  return null;
}
