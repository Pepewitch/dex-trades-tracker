import { describe, test, expect } from "bun:test";
import { isBaseOrStable, classifyTradeType, STABLECOINS, NATIVE_TOKENS } from "../src/constants/stablecoins.js";

describe("isBaseOrStable", () => {
  test("identifies Base USDC as stable", () => {
    expect(isBaseOrStable("base", "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913")).toBe(true);
  });

  test("identifies Base WETH as native", () => {
    expect(isBaseOrStable("base", "0x4200000000000000000000000000000000000006")).toBe(true);
  });

  test("handles EVM case-insensitive comparison", () => {
    // Checksummed version should still match
    expect(isBaseOrStable("base", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")).toBe(true);
  });

  test("returns false for random EVM token", () => {
    expect(isBaseOrStable("base", "0x0000000000000000000000000000000000000001")).toBe(false);
  });

  test("identifies Solana USDC as stable", () => {
    expect(isBaseOrStable("solana", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")).toBe(true);
  });

  test("identifies Solana WSOL as native", () => {
    expect(isBaseOrStable("solana", "So11111111111111111111111111111111111111112")).toBe(true);
  });

  test("returns false for random Solana mint", () => {
    expect(isBaseOrStable("solana", "RandomMint111111111111111111111111111111111")).toBe(false);
  });

  test("returns false for unknown chain", () => {
    expect(isBaseOrStable("unknown_chain", "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913")).toBe(false);
  });
});

describe("classifyTradeType", () => {
  // Base chain tests
  test("buy: WETH → random token on Base", () => {
    expect(classifyTradeType(
      "base",
      "0x4200000000000000000000000000000000000006", // WETH
      "0x0000000000000000000000000000000000000abc", // random token
    )).toBe("buy");
  });

  test("buy: USDC → random token on Base", () => {
    expect(classifyTradeType(
      "base",
      "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", // USDC
      "0x0000000000000000000000000000000000000abc",
    )).toBe("buy");
  });

  test("sell: random token → WETH on Base", () => {
    expect(classifyTradeType(
      "base",
      "0x0000000000000000000000000000000000000abc",
      "0x4200000000000000000000000000000000000006", // WETH
    )).toBe("sell");
  });

  test("sell: random token → USDC on Base", () => {
    expect(classifyTradeType(
      "base",
      "0x0000000000000000000000000000000000000abc",
      "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", // USDC
    )).toBe("sell");
  });

  test("swap: token → token on Base", () => {
    expect(classifyTradeType(
      "base",
      "0x0000000000000000000000000000000000000abc",
      "0x0000000000000000000000000000000000000def",
    )).toBe("swap");
  });

  test("swap: stable → stable on Base", () => {
    expect(classifyTradeType(
      "base",
      "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // USDC
      "0x50c5725949a6f0c72e6c4a641f24049a917db0cb", // DAI
    )).toBe("swap");
  });

  // Solana chain tests
  test("buy: WSOL → random token on Solana", () => {
    expect(classifyTradeType(
      "solana",
      "So11111111111111111111111111111111111111112", // WSOL
      "RandomMint111111111111111111111111111111111",
    )).toBe("buy");
  });

  test("sell: random token → USDC on Solana", () => {
    expect(classifyTradeType(
      "solana",
      "RandomMint111111111111111111111111111111111",
      "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
    )).toBe("sell");
  });

  test("swap: token → token on Solana", () => {
    expect(classifyTradeType(
      "solana",
      "TokenMintA11111111111111111111111111111111111",
      "TokenMintB11111111111111111111111111111111111",
    )).toBe("swap");
  });
});

describe("stablecoin/native config integrity", () => {
  test("each chain has at least one stablecoin", () => {
    for (const [chain, coins] of Object.entries(STABLECOINS)) {
      expect(coins.length).toBeGreaterThan(0);
    }
  });

  test("each chain has at least one native token", () => {
    for (const [chain, tokens] of Object.entries(NATIVE_TOKENS)) {
      expect(tokens.length).toBeGreaterThan(0);
    }
  });

  test("EVM stablecoin addresses are lowercase", () => {
    for (const addr of STABLECOINS.base ?? []) {
      expect(addr).toBe(addr.toLowerCase());
    }
  });

  test("EVM native token addresses are lowercase", () => {
    for (const addr of NATIVE_TOKENS.base ?? []) {
      expect(addr).toBe(addr.toLowerCase());
    }
  });
});
