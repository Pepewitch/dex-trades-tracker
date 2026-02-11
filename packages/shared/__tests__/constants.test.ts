import { describe, test, expect } from "bun:test";
import { SWAP_TOPICS, ALL_SWAP_TOPICS, BASE_FACTORIES, BALANCER_VAULT } from "../src/constants/evm.js";
import { DEX_PROGRAMS, PROGRAM_TO_DEX, ALL_DEX_PROGRAM_IDS } from "../src/constants/solana.js";

describe("EVM constants", () => {
  test("SWAP_TOPICS contains exactly 3 topic hashes", () => {
    expect(Object.keys(SWAP_TOPICS)).toHaveLength(3);
  });

  test("ALL_SWAP_TOPICS is an array of 3 hashes", () => {
    expect(ALL_SWAP_TOPICS).toHaveLength(3);
  });

  test("topic hashes are valid 66-char hex strings (0x + 64)", () => {
    for (const topic of ALL_SWAP_TOPICS) {
      expect(topic).toMatch(/^0x[0-9a-f]{64}$/);
    }
  });

  test("BASE_FACTORIES has entries for all supported DEXes", () => {
    const dexNames = Object.values(BASE_FACTORIES);
    expect(dexNames).toContain("uniswap_v2");
    expect(dexNames).toContain("uniswap_v3");
    expect(dexNames).toContain("sushiswap_v2");
    expect(dexNames).toContain("pancakeswap_v2");
    expect(dexNames).toContain("pancakeswap_v3");
    expect(dexNames).toContain("aerodrome_amm");
    expect(dexNames).toContain("aerodrome_slipstream");
  });

  test("factory addresses are valid Ethereum addresses", () => {
    for (const addr of Object.keys(BASE_FACTORIES)) {
      expect(addr).toMatch(/^0x[0-9a-fA-F]{40}$/);
    }
  });

  test("BALANCER_VAULT is a valid Ethereum address", () => {
    expect(BALANCER_VAULT).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });
});

describe("Solana constants", () => {
  test("DEX_PROGRAMS has all expected programs", () => {
    expect(DEX_PROGRAMS.JUPITER_V6).toBeDefined();
    expect(DEX_PROGRAMS.RAYDIUM_AMM_V4).toBeDefined();
    expect(DEX_PROGRAMS.RAYDIUM_CLMM).toBeDefined();
    expect(DEX_PROGRAMS.RAYDIUM_CPMM).toBeDefined();
    expect(DEX_PROGRAMS.ORCA_WHIRLPOOL).toBeDefined();
    expect(DEX_PROGRAMS.METEORA_DLMM).toBeDefined();
    expect(DEX_PROGRAMS.METEORA_DYNAMIC).toBeDefined();
    expect(DEX_PROGRAMS.PUMPFUN_BONDING).toBeDefined();
    expect(DEX_PROGRAMS.PUMPSWAP_AMM).toBeDefined();
  });

  test("every DEX program has a reverse mapping in PROGRAM_TO_DEX", () => {
    for (const programId of Object.values(DEX_PROGRAMS)) {
      expect(PROGRAM_TO_DEX[programId]).toBeDefined();
    }
  });

  test("ALL_DEX_PROGRAM_IDS matches DEX_PROGRAMS values", () => {
    expect(ALL_DEX_PROGRAM_IDS.sort()).toEqual(Object.values(DEX_PROGRAMS).sort());
  });

  test("program IDs are valid Base58 strings (32-44 chars)", () => {
    for (const id of ALL_DEX_PROGRAM_IDS) {
      expect(id.length).toBeGreaterThanOrEqual(32);
      expect(id.length).toBeLessThanOrEqual(44);
      expect(id).toMatch(/^[1-9A-HJ-NP-Za-km-z]+$/); // Base58 charset
    }
  });
});
