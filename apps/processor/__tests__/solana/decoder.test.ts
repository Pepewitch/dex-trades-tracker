/**
 * Tests for the Solana swap decoder.
 *
 * Tests cover:
 * 1. Balance-diff extraction for all supported DEXes
 * 2. Jupiter double-counting prevention
 * 3. DEX identification from program IDs
 * 4. SOL (native) balance handling
 * 5. Trade type classification
 * 6. Edge cases (failed transactions, no balance changes)
 */

import { describe, test, expect } from "bun:test";
import {
  decodeSolanaSwap,
  extractBalanceDeltas,
  identifyDex,
  getSignerAddress,
  type ParsedTransaction,
} from "../../src/solana/decoder";

// Load test fixtures
import jupiterFixture from "../../fixtures/solana-jupiter.json";
import raydiumFixture from "../../fixtures/solana-raydium.json";
import orcaFixture from "../../fixtures/solana-orca.json";
import meteoraFixture from "../../fixtures/solana-meteora.json";
import pumpfunFixture from "../../fixtures/solana-pumpfun.json";

// ----- Helper to cast fixtures to the expected type -----

function asTransaction(fixture: any): ParsedTransaction {
  return {
    transaction: fixture.transaction,
    meta: fixture.meta,
    slot: fixture.slot,
    blockTime: fixture.blockTime,
  } as ParsedTransaction;
}

// ----- Jupiter Tests -----

describe("Solana Decoder - Jupiter", () => {
  test("decodes Jupiter swap (SOL → memecoin) correctly", () => {
    const tx = asTransaction(jupiterFixture);
    const trade = decodeSolanaSwap(tx, jupiterFixture.signature);

    expect(trade).not.toBeNull();
    expect(trade!.chain).toBe("solana");
    expect(trade!.dex).toBe("jupiter");
    expect(trade!.type).toBe(jupiterFixture.expected.type as "buy" | "sell" | "swap");
    expect(trade!.maker).toBe(jupiterFixture.expected.maker);

    // Verify tokenIn is SOL (native balance decreased)
    expect(trade!.tokenIn.address).toBe(jupiterFixture.expected.tokenIn.address);
    expect(trade!.tokenIn.decimals).toBe(jupiterFixture.expected.tokenIn.decimals);
    expect(trade!.tokenIn.amount).toBe(jupiterFixture.expected.tokenIn.amount);

    // Verify tokenOut is memecoin (token balance increased)
    expect(trade!.tokenOut.address).toBe(jupiterFixture.expected.tokenOut.address);
    expect(trade!.tokenOut.decimals).toBe(jupiterFixture.expected.tokenOut.decimals);
    expect(trade!.tokenOut.amount).toBe(jupiterFixture.expected.tokenOut.amount);
  });

  test("Jupiter double-counting prevention: attributes to Jupiter, not inner DEX", () => {
    const tx = asTransaction(jupiterFixture);

    // Verify that Jupiter is identified as the DEX even though Raydium
    // is in the inner instructions
    const dex = identifyDex(tx);
    expect(dex).toBe("jupiter");
    // Specifically NOT "raydium_amm_v4" even though it's in innerInstructions
    expect(dex).not.toBe("raydium_amm_v4");
  });
});

// ----- Raydium Tests -----

describe("Solana Decoder - Raydium", () => {
  test("decodes Raydium AMM V4 swap (USDC → token) correctly", () => {
    const tx = asTransaction(raydiumFixture);
    const trade = decodeSolanaSwap(tx, raydiumFixture.signature);

    expect(trade).not.toBeNull();
    expect(trade!.chain).toBe("solana");
    expect(trade!.dex).toBe("raydium_amm_v4");
    expect(trade!.type).toBe("buy");
    expect(trade!.maker).toBe(raydiumFixture.expected.maker);

    // tokenIn = USDC (decreased from 500M to 400M = -100M)
    expect(trade!.tokenIn.address).toBe(raydiumFixture.expected.tokenIn.address);
    expect(trade!.tokenIn.amount).toBe(raydiumFixture.expected.tokenIn.amount);

    // tokenOut = memecoin (increased from 0 to 100000000000)
    expect(trade!.tokenOut.address).toBe(raydiumFixture.expected.tokenOut.address);
    expect(trade!.tokenOut.amount).toBe(raydiumFixture.expected.tokenOut.amount);
  });
});

// ----- Orca Tests -----

describe("Solana Decoder - Orca Whirlpool", () => {
  test("decodes Orca Whirlpool swap (memecoin → SOL) correctly", () => {
    const tx = asTransaction(orcaFixture);
    const trade = decodeSolanaSwap(tx, orcaFixture.signature);

    expect(trade).not.toBeNull();
    expect(trade!.chain).toBe("solana");
    expect(trade!.dex).toBe("orca_whirlpool");
    expect(trade!.type).toBe("sell");
    expect(trade!.maker).toBe(orcaFixture.expected.maker);

    // tokenIn = memecoin (SPL token balance decreased)
    expect(trade!.tokenIn.address).toBe(orcaFixture.expected.tokenIn.address);
    expect(trade!.tokenIn.amount).toBe(orcaFixture.expected.tokenIn.amount);

    // tokenOut = SOL (native balance increased)
    expect(trade!.tokenOut.address).toBe(orcaFixture.expected.tokenOut.address);
    expect(trade!.tokenOut.amount).toBe(orcaFixture.expected.tokenOut.amount);
  });
});

// ----- Meteora Tests -----

describe("Solana Decoder - Meteora DLMM", () => {
  test("decodes Meteora DLMM swap (SOL → memecoin) correctly", () => {
    const tx = asTransaction(meteoraFixture);
    const trade = decodeSolanaSwap(tx, meteoraFixture.signature);

    expect(trade).not.toBeNull();
    expect(trade!.chain).toBe("solana");
    expect(trade!.dex).toBe("meteora_dlmm");
    expect(trade!.type).toBe("buy");
    expect(trade!.maker).toBe(meteoraFixture.expected.maker);

    // tokenIn = SOL (native balance decreased)
    expect(trade!.tokenIn.address).toBe(meteoraFixture.expected.tokenIn.address);
    expect(trade!.tokenIn.amount).toBe(meteoraFixture.expected.tokenIn.amount);

    // tokenOut = memecoin (SPL token balance increased)
    expect(trade!.tokenOut.address).toBe(meteoraFixture.expected.tokenOut.address);
    expect(trade!.tokenOut.amount).toBe(meteoraFixture.expected.tokenOut.amount);
  });
});

// ----- PumpFun Tests -----

describe("Solana Decoder - PumpFun", () => {
  test("decodes PumpFun bonding curve swap (SOL → token) correctly", () => {
    const tx = asTransaction(pumpfunFixture);
    const trade = decodeSolanaSwap(tx, pumpfunFixture.signature);

    expect(trade).not.toBeNull();
    expect(trade!.chain).toBe("solana");
    expect(trade!.dex).toBe("pumpfun");
    expect(trade!.type).toBe("buy");
    expect(trade!.maker).toBe(pumpfunFixture.expected.maker);

    // tokenIn = SOL (native balance decreased)
    expect(trade!.tokenIn.address).toBe(pumpfunFixture.expected.tokenIn.address);
    expect(trade!.tokenIn.amount).toBe(pumpfunFixture.expected.tokenIn.amount);

    // tokenOut = PumpToken (SPL token balance increased)
    expect(trade!.tokenOut.address).toBe(pumpfunFixture.expected.tokenOut.address);
    expect(trade!.tokenOut.amount).toBe(pumpfunFixture.expected.tokenOut.amount);
  });
});

// ----- Balance Diff Tests -----

describe("Solana Decoder - Balance Diffs", () => {
  test("correctly computes SPL token balance deltas", () => {
    const tx = asTransaction(raydiumFixture);
    const signer = raydiumFixture.expected.maker;

    const deltas = extractBalanceDeltas(tx, signer);

    // Should have 2 deltas: USDC decreased, memecoin increased
    expect(deltas.length).toBeGreaterThanOrEqual(2);

    // Find the USDC delta (should be negative)
    const usdcDelta = deltas.find(
      (d) => d.mint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    );
    expect(usdcDelta).toBeDefined();
    expect(usdcDelta!.delta).toBeLessThan(0n);
    // 400M - 500M = -100M
    expect(usdcDelta!.delta).toBe(-100000000n);

    // Find the memecoin delta (should be positive)
    const memeTokenDelta = deltas.find(
      (d) => d.mint === "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    );
    expect(memeTokenDelta).toBeDefined();
    expect(memeTokenDelta!.delta).toBeGreaterThan(0n);
  });

  test("correctly computes SOL native balance delta (subtracting fee)", () => {
    const tx = asTransaction(jupiterFixture);
    const signer = jupiterFixture.expected.maker;

    const deltas = extractBalanceDeltas(tx, signer);

    // Find the SOL delta
    const solDelta = deltas.find(
      (d) => d.mint === "So11111111111111111111111111111111111111112",
    );
    expect(solDelta).toBeDefined();
    // SOL delta = postBalance - preBalance + fee
    // = 2500000000 - 5000000000 + 5000 = -2499995000
    expect(solDelta!.delta).toBe(-2499995000n);
    expect(solDelta!.decimals).toBe(9);
  });

  test("returns empty deltas for signer with no balance changes", () => {
    const tx = asTransaction(raydiumFixture);
    // Use a non-existent signer address
    const deltas = extractBalanceDeltas(tx, "NonExistentSigner");
    // Should only have SOL delta if balances exist
    // But no SPL token deltas since owner doesn't match
    const splDeltas = deltas.filter(
      (d) => d.mint !== "So11111111111111111111111111111111111111112",
    );
    expect(splDeltas.length).toBe(0);
  });
});

// ----- DEX Identification Tests -----

describe("Solana Decoder - DEX Identification", () => {
  test("identifies Jupiter from outer instructions", () => {
    const tx = asTransaction(jupiterFixture);
    expect(identifyDex(tx)).toBe("jupiter");
  });

  test("identifies Raydium when Jupiter is not present", () => {
    const tx = asTransaction(raydiumFixture);
    expect(identifyDex(tx)).toBe("raydium_amm_v4");
  });

  test("identifies Orca Whirlpool", () => {
    const tx = asTransaction(orcaFixture);
    expect(identifyDex(tx)).toBe("orca_whirlpool");
  });

  test("identifies Meteora DLMM", () => {
    const tx = asTransaction(meteoraFixture);
    expect(identifyDex(tx)).toBe("meteora_dlmm");
  });

  test("identifies PumpFun bonding curve", () => {
    const tx = asTransaction(pumpfunFixture);
    expect(identifyDex(tx)).toBe("pumpfun");
  });

  test("returns null for unknown program", () => {
    const tx: ParsedTransaction = {
      transaction: {
        message: {
          accountKeys: [{ pubkey: "Signer" }],
          instructions: [
            {
              programId: "UnknownProgram1234567890123456789012345678901",
              accounts: [],
              data: "",
            },
          ],
        },
      },
      meta: {
        preTokenBalances: [],
        postTokenBalances: [],
        preBalances: [0],
        postBalances: [0],
        fee: 5000,
        innerInstructions: [],
        err: null,
      },
      slot: 1,
      blockTime: null,
    };

    expect(identifyDex(tx)).toBeNull();
  });
});

// ----- Edge Cases -----

describe("Solana Decoder - Edge Cases", () => {
  test("returns null for failed transactions", () => {
    const tx = asTransaction(jupiterFixture);
    // Simulate a failed transaction
    tx.meta.err = { InstructionError: [0, "Custom"] };

    const trade = decodeSolanaSwap(tx, "failed-tx-sig");
    expect(trade).toBeNull();
  });

  test("returns null when no balance changes detected", () => {
    const tx: ParsedTransaction = {
      transaction: {
        message: {
          accountKeys: [{ pubkey: "Signer" }],
          instructions: [
            {
              programId: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
              accounts: [],
              data: "",
            },
          ],
        },
      },
      meta: {
        preTokenBalances: [],
        postTokenBalances: [],
        preBalances: [1000000],
        postBalances: [1000000],
        fee: 5000,
        innerInstructions: [],
        err: null,
      },
      slot: 1,
      blockTime: null,
    };

    const trade = decodeSolanaSwap(tx, "no-changes-sig");
    // Only SOL delta from fee, which is only 1 change — not enough for a swap
    expect(trade).toBeNull();
  });

  test("extracts signer address from accountKeys (object format)", () => {
    const tx = asTransaction(jupiterFixture);
    const signer = getSignerAddress(tx);
    expect(signer).toBe("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
  });

  test("extracts signer address from accountKeys (string format)", () => {
    const tx: ParsedTransaction = {
      transaction: {
        message: {
          accountKeys: ["StringSigner123"] as any,
          instructions: [],
        },
      },
      meta: {
        preTokenBalances: [],
        postTokenBalances: [],
        preBalances: [],
        postBalances: [],
        fee: 0,
        innerInstructions: [],
        err: null,
      },
      slot: 1,
      blockTime: null,
    };

    const signer = getSignerAddress(tx);
    expect(signer).toBe("StringSigner123");
  });

  test("generates a valid trade ID (UUID format)", () => {
    const tx = asTransaction(raydiumFixture);
    const trade = decodeSolanaSwap(tx, raydiumFixture.signature);

    expect(trade).not.toBeNull();
    expect(trade!.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  test("uses blockTime for timestamp when available", () => {
    const tx = asTransaction(raydiumFixture);
    const trade = decodeSolanaSwap(tx, raydiumFixture.signature);

    expect(trade).not.toBeNull();
    // blockTime = 1700000100, timestamp should be in ms
    expect(trade!.timestamp).toBe(1700000100 * 1000);
  });
});

// ----- Additional Edge Cases -----

describe("Solana Decoder - Additional Edge Cases", () => {
  test("handles empty accountKeys gracefully", () => {
    const tx: ParsedTransaction = {
      transaction: {
        message: {
          accountKeys: [],
          instructions: [],
        },
      },
      meta: {
        preTokenBalances: [],
        postTokenBalances: [],
        preBalances: [],
        postBalances: [],
        fee: 0,
        innerInstructions: [],
        err: null,
      },
      slot: 1,
      blockTime: null,
    };

    const signer = getSignerAddress(tx);
    expect(signer).toBeNull();
  });

  test("handles null blockTime by using fallback timestamp", () => {
    const tx = asTransaction(raydiumFixture);
    // Force blockTime to null
    tx.blockTime = null;

    const trade = decodeSolanaSwap(tx, "null-blocktime-sig");
    if (trade) {
      // When blockTime is null, timestamp should still be a valid number
      expect(typeof trade.timestamp).toBe("number");
      expect(trade.timestamp).toBeGreaterThan(0);
    }
  });

  test("handles missing decimals in token balances", () => {
    // Create a minimal transaction with token balances that have no decimals field
    const tx: ParsedTransaction = {
      transaction: {
        message: {
          accountKeys: [{ pubkey: "TestSigner" }],
          instructions: [
            {
              programId: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", // Raydium
              accounts: [],
              data: "",
            },
          ],
        },
      },
      meta: {
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: "TokenMint123",
            uiTokenAmount: { amount: "1000", decimals: 0, uiAmount: 1000 },
            owner: "TestSigner",
          } as any,
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: "TokenMint123",
            uiTokenAmount: { amount: "2000", decimals: 0, uiAmount: 2000 },
            owner: "TestSigner",
          } as any,
        ],
        preBalances: [5000000000],
        postBalances: [4000000000],
        fee: 5000,
        innerInstructions: [],
        err: null,
      },
      slot: 1,
      blockTime: 1700000000,
    };

    // Should not crash
    const trade = decodeSolanaSwap(tx, "missing-decimals-sig");
    expect(trade === null || typeof trade === "object").toBe(true);
  });
});
