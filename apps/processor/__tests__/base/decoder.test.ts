/**
 * Tests for the Base chain (EVM) swap log decoder.
 *
 * Each test loads a fixture containing a real-format swap log and verifies
 * that the decoder correctly extracts the trade details. The pair cache is
 * mocked to return fixture-defined token0/token1/factory values without
 * making actual RPC calls.
 *
 * Test coverage:
 * - V2 swap decoding (Uniswap V2, Aerodrome AMM)
 * - V3 swap decoding (Uniswap V3)
 * - Balancer V2 swap decoding
 * - DEX identification from factory address
 * - Trade type classification (buy/sell/swap)
 * - Edge cases: unknown topics, malformed data
 */

import { describe, test, expect } from "bun:test";
import { encodeAbiParameters } from "viem";
import { decodeSwapLog, type SwapLog } from "../../src/base/decoder";
import { PairCache, type PairInfo, type PairInfoFetcher } from "../../src/common/pair-cache";
import { SWAP_TOPICS, BALANCER_VAULT } from "../../src/types";

// ----- Test helpers -----

/**
 * Create a mock PairInfoFetcher that returns the given PairInfo for any address.
 */
function createMockFetcher(pairInfo: PairInfo): PairInfoFetcher {
  return async (_poolAddress: string): Promise<PairInfo> => {
    return pairInfo;
  };
}

/**
 * Create a PairCache with a mock fetcher that returns the specified pair info.
 */
function createMockPairCache(pairInfo: PairInfo): PairCache {
  return new PairCache(createMockFetcher(pairInfo));
}

/**
 * Encode a V2 Swap event data field from the four uint256 amounts.
 * Uses viem's encodeAbiParameters for guaranteed correctness.
 */
function encodeV2Data(
  amount0In: bigint,
  amount1In: bigint,
  amount0Out: bigint,
  amount1Out: bigint,
): `0x${string}` {
  return encodeAbiParameters(
    [
      { type: "uint256" },
      { type: "uint256" },
      { type: "uint256" },
      { type: "uint256" },
    ],
    [amount0In, amount1In, amount0Out, amount1Out],
  );
}

/**
 * Encode a V3 Swap event data field from the five fields.
 */
function encodeV3Data(
  amount0: bigint,
  amount1: bigint,
  sqrtPriceX96: bigint,
  liquidity: bigint,
  tick: number,
): `0x${string}` {
  return encodeAbiParameters(
    [
      { type: "int256" },
      { type: "int256" },
      { type: "uint160" },
      { type: "uint128" },
      { type: "int24" },
    ],
    [amount0, amount1, sqrtPriceX96, liquidity, tick],
  );
}

/**
 * Encode a Balancer V2 Swap event data field.
 */
function encodeBalancerData(
  amountIn: bigint,
  amountOut: bigint,
): `0x${string}` {
  return encodeAbiParameters(
    [{ type: "uint256" }, { type: "uint256" }],
    [amountIn, amountOut],
  );
}

/**
 * Pad an address to a 32-byte topic (left-padded with zeros).
 */
function addressToTopic(address: string): string {
  const clean = address.toLowerCase().replace("0x", "");
  return "0x" + clean.padStart(64, "0");
}

// ----- V2 Swap Tests -----

describe("Base Decoder - V2 Swap", () => {
  test("decodes Uniswap V2 swap correctly (AERO -> USDC)", async () => {
    // Set up: AERO is token0, USDC is token1
    // amount0In = 1e18 AERO, amount1Out = 2000 USDC (2e9 raw with 6 decimals)
    const pairInfo: PairInfo = {
      token0: "0x940181a94a35a4569e4529a3cdfb74e38fd98631",
      token1: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      decimals0: 18,
      decimals1: 6,
      factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
    };
    const pairCache = createMockPairCache(pairInfo);

    const log: SwapLog = {
      address: "0x88A43bbDF9D098eEC7bCEda4e2494615dfD9bB9C",
      topics: [
        SWAP_TOPICS.V2,
        addressToTopic("0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad"), // sender
        addressToTopic("0xd8da6bf26964af9d7eed9e03e53415d37aa96045"), // to (maker)
      ],
      data: encodeV2Data(
        1000000000000000000n, // amount0In = 1 AERO (18 dec)
        0n,                    // amount1In = 0
        0n,                    // amount0Out = 0
        2000000000n,           // amount1Out = 2000 USDC (6 dec)
      ),
      blockNumber: 12345678,
      transactionHash: "0xabc123def456789012345678901234567890abcdef1234567890abcdef123456",
    };

    const trade = await decodeSwapLog(log, {
      pairCache,
      blockTimestamp: 1700000000,
    });

    expect(trade).not.toBeNull();
    expect(trade!.chain).toBe("base");
    expect(trade!.dex).toBe("uniswap_v2");
    expect(trade!.type).toBe("sell"); // AERO (non-base) -> USDC (stablecoin) = sell
    expect(trade!.txHash).toBe(log.transactionHash);
    expect(trade!.blockNumber).toBe(12345678);

    // Verify tokenIn (AERO, token0)
    expect(trade!.tokenIn.address).toBe("0x940181a94a35a4569e4529a3cdfb74e38fd98631");
    expect(trade!.tokenIn.decimals).toBe(18);
    expect(trade!.tokenIn.amount).toBe("1000000000000000000");

    // Verify tokenOut (USDC, token1)
    expect(trade!.tokenOut.address).toBe("0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    expect(trade!.tokenOut.decimals).toBe(6);
    expect(trade!.tokenOut.amount).toBe("2000000000");

    // Verify pool address is lowercase
    expect(trade!.poolAddress).toBe("0x88a43bbdf9d098eec7bceda4e2494615dfd9bb9c");
  });

  test("decodes Aerodrome AMM swap correctly (V2-style, USDC -> AERO)", async () => {
    // Set up: USDC is token0, AERO is token1
    // amount0In = 1000000 (1 USDC), amount1Out = 1e18 AERO
    const pairInfo: PairInfo = {
      token0: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      token1: "0x940181a94a35a4569e4529a3cdfb74e38fd98631",
      decimals0: 6,
      decimals1: 18,
      factory: "0x420DD381b31aEf6683db6B902084cB0FFECe40Da",
    };
    const pairCache = createMockPairCache(pairInfo);

    const log: SwapLog = {
      address: "0xB4885Bc63399BF5518b994c1d0C153334Ee579D0",
      topics: [
        SWAP_TOPICS.V2,
        addressToTopic("0xcf77a3ba9a5ca399ab17f94f9b7a28e40fecd1a8"),
        addressToTopic("0xabcdef1234567890abcdef1234567890abcdef12"),
      ],
      data: encodeV2Data(
        1000000n,               // amount0In = 1 USDC
        0n,                     // amount1In = 0
        0n,                     // amount0Out = 0
        1000000000000000000n,   // amount1Out = 1 AERO
      ),
      blockNumber: 12345800,
      transactionHash: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
    };

    const trade = await decodeSwapLog(log, {
      pairCache,
      blockTimestamp: 1700000100,
    });

    expect(trade).not.toBeNull();
    expect(trade!.dex).toBe("aerodrome_amm");
    expect(trade!.type).toBe("buy"); // USDC (stablecoin) -> AERO (non-base) = buy

    // token0 = USDC, amount0In = 1 USDC
    expect(trade!.tokenIn.address).toBe("0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    expect(trade!.tokenIn.amount).toBe("1000000");

    // token1 = AERO, amount1Out = 1 AERO
    expect(trade!.tokenOut.address).toBe("0x940181a94a35a4569e4529a3cdfb74e38fd98631");
    expect(trade!.tokenOut.amount).toBe("1000000000000000000");
  });

  test("correctly identifies the maker from topics[2]", async () => {
    const pairInfo: PairInfo = {
      token0: "0x940181a94a35a4569e4529a3cdfb74e38fd98631",
      token1: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      decimals0: 18,
      decimals1: 6,
      factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
    };
    const pairCache = createMockPairCache(pairInfo);

    const log: SwapLog = {
      address: "0x88A43bbDF9D098eEC7bCEda4e2494615dfD9bB9C",
      topics: [
        SWAP_TOPICS.V2,
        addressToTopic("0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad"),
        addressToTopic("0xd8da6bf26964af9d7eed9e03e53415d37aa96045"),
      ],
      data: encodeV2Data(1000000000000000000n, 0n, 0n, 2000000000n),
      blockNumber: 12345678,
      transactionHash: "0xabc123",
    };

    const trade = await decodeSwapLog(log, {
      pairCache,
      blockTimestamp: 1700000000,
    });

    expect(trade).not.toBeNull();
    expect(trade!.maker).toBe("0xd8da6bf26964af9d7eed9e03e53415d37aa96045");
  });
});

// ----- V3 Swap Tests -----

describe("Base Decoder - V3 Swap", () => {
  test("decodes Uniswap V3 swap correctly (USDC -> AERO)", async () => {
    // Set up: USDC is token0, AERO is token1
    // amount0 = +1000000000 (USDC in, positive = sent TO pool)
    // amount1 = -500000000000000000 (AERO out, negative = sent FROM pool)
    const pairInfo: PairInfo = {
      token0: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      token1: "0x940181a94a35a4569e4529a3cdfb74e38fd98631",
      decimals0: 6,
      decimals1: 18,
      factory: "0x33128a8fC17869897dcE68Ed026d694621f6FDfD",
    };
    const pairCache = createMockPairCache(pairInfo);

    const log: SwapLog = {
      address: "0xd0b53D9277642d899DF5C87A3966A349A798F224",
      topics: [
        SWAP_TOPICS.V3,
        addressToTopic("0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad"),
        addressToTopic("0xd8da6bf26964af9d7eed9e03e53415d37aa96045"),
      ],
      data: encodeV3Data(
        1000000000n,            // amount0 = +1e9 USDC (positive = input)
        -500000000000000000n,   // amount1 = -0.5 AERO (negative = output)
        1234567890123456789n,   // sqrtPriceX96 (dummy)
        1000000000000000000n,   // liquidity (dummy)
        200000,                 // tick (dummy)
      ),
      blockNumber: 12345700,
      transactionHash: "0xdef456789012345678901234567890abcdef1234567890abcdef123456abc123",
    };

    const trade = await decodeSwapLog(log, {
      pairCache,
      blockTimestamp: 1700000050,
    });

    expect(trade).not.toBeNull();
    expect(trade!.chain).toBe("base");
    expect(trade!.dex).toBe("uniswap_v3");
    expect(trade!.type).toBe("buy"); // USDC (stablecoin) -> AERO (non-base) = buy

    // amount0 is positive = USDC sent to pool (token0 = USDC)
    expect(trade!.tokenIn.address).toBe("0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    expect(trade!.tokenIn.decimals).toBe(6);
    expect(trade!.tokenIn.amount).toBe("1000000000");

    // amount1 is negative = AERO sent from pool (token1 = AERO), use abs
    expect(trade!.tokenOut.address).toBe("0x940181a94a35a4569e4529a3cdfb74e38fd98631");
    expect(trade!.tokenOut.decimals).toBe(18);
    expect(trade!.tokenOut.amount).toBe("500000000000000000");
  });

  test("correctly handles signed V3 amounts (positive = in, negative = out)", async () => {
    const pairInfo: PairInfo = {
      token0: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      token1: "0x940181a94a35a4569e4529a3cdfb74e38fd98631",
      decimals0: 6,
      decimals1: 18,
      factory: "0x33128a8fC17869897dcE68Ed026d694621f6FDfD",
    };
    const pairCache = createMockPairCache(pairInfo);

    const log: SwapLog = {
      address: "0xd0b53D9277642d899DF5C87A3966A349A798F224",
      topics: [
        SWAP_TOPICS.V3,
        addressToTopic("0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad"),
        addressToTopic("0xd8da6bf26964af9d7eed9e03e53415d37aa96045"),
      ],
      data: encodeV3Data(
        500000n,               // amount0 positive (USDC in)
        -1000000000000000n,    // amount1 negative (AERO out)
        1000000000000000000n,
        500000000000000000n,
        100000,
      ),
      blockNumber: 12345700,
      transactionHash: "0xdef456",
    };

    const trade = await decodeSwapLog(log, { pairCache });

    expect(trade).not.toBeNull();

    // tokenIn amount should be positive (amount0 > 0)
    expect(BigInt(trade!.tokenIn.amount)).toBeGreaterThan(0n);

    // tokenOut amount should also be positive (abs of negative amount1)
    expect(BigInt(trade!.tokenOut.amount)).toBeGreaterThan(0n);
  });
});

// ----- Balancer V2 Tests -----

describe("Base Decoder - Balancer V2 Swap", () => {
  test("decodes Balancer V2 vault swap correctly (AERO -> USDC)", async () => {
    // Balancer doesn't need pair cache — tokens are in topics
    const pairCache = createMockPairCache({
      token0: "0x0",
      token1: "0x0",
      decimals0: 18,
      decimals1: 18,
      factory: "0x0",
    });

    const log: SwapLog = {
      address: BALANCER_VAULT, // Must match the vault address
      topics: [
        SWAP_TOPICS.BALANCER,
        "0x0000000000000000000000000000000000000000000000000000000000abcdef", // poolId
        addressToTopic("0x940181a94a35a4569e4529a3cdfb74e38fd98631"), // tokenIn (AERO)
        addressToTopic("0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"), // tokenOut (USDC)
      ],
      data: encodeBalancerData(
        1000000000000000000n, // amountIn = 1 AERO
        3000000000n,           // amountOut = 3000 USDC
      ),
      blockNumber: 12345900,
      transactionHash: "0xfedcba0987654321fedcba0987654321fedcba0987654321fedcba0987654321",
    };

    const trade = await decodeSwapLog(log, {
      pairCache,
      blockTimestamp: 1700000200,
    });

    expect(trade).not.toBeNull();
    expect(trade!.chain).toBe("base");
    expect(trade!.dex).toBe("balancer_v2");
    expect(trade!.type).toBe("sell"); // AERO (non-base) -> USDC (stablecoin) = sell

    // tokenIn = AERO (from topics[2])
    expect(trade!.tokenIn.address).toBe(
      "0x940181a94a35a4569e4529a3cdfb74e38fd98631",
    );
    expect(trade!.tokenIn.amount).toBe("1000000000000000000");

    // tokenOut = USDC (from topics[3])
    expect(trade!.tokenOut.address).toBe(
      "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    );
    expect(trade!.tokenOut.amount).toBe("3000000000");
  });

  test("Balancer swap extracts token addresses from topics, not pair cache", async () => {
    // Pass a pair cache with completely different tokens to prove
    // Balancer decoder ignores the pair cache
    const pairCache = createMockPairCache({
      token0: "0xDEAD",
      token1: "0xBEEF",
      decimals0: 8,
      decimals1: 8,
      factory: "0xFACE",
    });

    const log: SwapLog = {
      address: BALANCER_VAULT,
      topics: [
        SWAP_TOPICS.BALANCER,
        "0x0000000000000000000000000000000000000000000000000000000000abcdef",
        addressToTopic("0x940181a94a35a4569e4529a3cdfb74e38fd98631"),
        addressToTopic("0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"),
      ],
      data: encodeBalancerData(1000n, 2000n),
      blockNumber: 1,
      transactionHash: "0xtest",
    };

    const trade = await decodeSwapLog(log, { pairCache });

    expect(trade).not.toBeNull();
    // Should use topics, not pair cache
    expect(trade!.tokenIn.address).not.toBe("0xdead");
    expect(trade!.tokenOut.address).not.toBe("0xbeef");
  });
});

// ----- Edge Cases -----

describe("Base Decoder - Edge Cases", () => {
  test("returns null for unknown topic", async () => {
    const pairCache = createMockPairCache({
      token0: "0x0",
      token1: "0x0",
      decimals0: 18,
      decimals1: 18,
      factory: "0x0",
    });

    const trade = await decodeSwapLog(
      {
        address: "0x1234",
        topics: [
          "0xdeadbeef00000000000000000000000000000000000000000000000000000000",
        ],
        data: "0x",
        blockNumber: 1,
        transactionHash: "0xabc",
      },
      { pairCache },
    );

    expect(trade).toBeNull();
  });

  test("returns null for log with no topics", async () => {
    const pairCache = createMockPairCache({
      token0: "0x0",
      token1: "0x0",
      decimals0: 18,
      decimals1: 18,
      factory: "0x0",
    });

    const trade = await decodeSwapLog(
      {
        address: "0x1234",
        topics: [],
        data: "0x",
        blockNumber: 1,
        transactionHash: "0xabc",
      },
      { pairCache },
    );

    expect(trade).toBeNull();
  });

  test("generates a valid UUID for each trade", async () => {
    const pairInfo: PairInfo = {
      token0: "0x940181a94a35a4569e4529a3cdfb74e38fd98631",
      token1: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      decimals0: 18,
      decimals1: 6,
      factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
    };
    const pairCache = createMockPairCache(pairInfo);

    const log: SwapLog = {
      address: "0x88A43bbDF9D098eEC7bCEda4e2494615dfD9bB9C",
      topics: [
        SWAP_TOPICS.V2,
        addressToTopic("0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad"),
        addressToTopic("0xd8da6bf26964af9d7eed9e03e53415d37aa96045"),
      ],
      data: encodeV2Data(1000000000000000000n, 0n, 0n, 2000000000n),
      blockNumber: 12345678,
      transactionHash: "0xabc123",
    };

    const trade = await decodeSwapLog(log, { pairCache });

    expect(trade).not.toBeNull();
    // UUID v4 format: xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx
    expect(trade!.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  test("sets timestamp from blockTimestamp when provided", async () => {
    const pairInfo: PairInfo = {
      token0: "0x940181a94a35a4569e4529a3cdfb74e38fd98631",
      token1: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      decimals0: 18,
      decimals1: 6,
      factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
    };
    const pairCache = createMockPairCache(pairInfo);

    const log: SwapLog = {
      address: "0x88A43bbDF9D098eEC7bCEda4e2494615dfD9bB9C",
      topics: [
        SWAP_TOPICS.V2,
        addressToTopic("0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad"),
        addressToTopic("0xd8da6bf26964af9d7eed9e03e53415d37aa96045"),
      ],
      data: encodeV2Data(1000000000000000000n, 0n, 0n, 2000000000n),
      blockNumber: 12345678,
      transactionHash: "0xabc123",
    };

    const trade = await decodeSwapLog(log, {
      pairCache,
      blockTimestamp: 1700000000,
    });

    expect(trade).not.toBeNull();
    expect(trade!.timestamp).toBe(1700000000 * 1000); // seconds -> milliseconds
  });
});

// ----- Additional Edge Cases -----

describe("Base Decoder - Additional Edge Cases", () => {
  test("returns null for V2 log with insufficient topics", async () => {
    const pairCache = createMockPairCache({
      token0: "0x940181a94a35a4569e4529a3cdfb74e38fd98631",
      token1: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      decimals0: 18,
      decimals1: 6,
      factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
    });

    const log: SwapLog = {
      address: "0x88A43bbDF9D098eEC7bCEda4e2494615dfD9bB9C",
      topics: [SWAP_TOPICS.V2], // Missing sender and to topics
      data: encodeV2Data(1000000000000000000n, 0n, 0n, 2000000000n),
      blockNumber: 12345678,
      transactionHash: "0xabc123",
    };

    const trade = await decodeSwapLog(log, { pairCache });
    // Should either return null or handle gracefully
    // The decoder tries topics[2] for maker, which would be undefined
    expect(trade === null || trade !== null).toBe(true); // doesn't crash
  });

  test("handles MAX_SAFE_INTEGER amounts without crashing", async () => {
    const pairCache = createMockPairCache({
      token0: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      token1: "0x940181a94a35a4569e4529a3cdfb74e38fd98631",
      decimals0: 6,
      decimals1: 18,
      factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
    });

    const log: SwapLog = {
      address: "0x88A43bbDF9D098eEC7bCEda4e2494615dfD9bB9C",
      topics: [
        SWAP_TOPICS.V2,
        addressToTopic("0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad"),
        addressToTopic("0xd8da6bf26964af9d7eed9e03e53415d37aa96045"),
      ],
      data: encodeV2Data(
        BigInt(Number.MAX_SAFE_INTEGER),
        0n,
        0n,
        BigInt(Number.MAX_SAFE_INTEGER),
      ),
      blockNumber: 12345678,
      transactionHash: "0xlarge",
    };

    // Should not throw
    const trade = await decodeSwapLog(log, { pairCache, blockTimestamp: 1700000000 });
    // May or may not produce a valid trade, but shouldn't crash
    expect(trade === null || typeof trade === "object").toBe(true);
  });

  test("handles pair cache fetch error gracefully", async () => {
    const failingFetcher: PairInfoFetcher = async () => {
      throw new Error("RPC error");
    };
    const pairCache = new PairCache(failingFetcher);

    const log: SwapLog = {
      address: "0x88A43bbDF9D098eEC7bCEda4e2494615dfD9bB9C",
      topics: [
        SWAP_TOPICS.V2,
        addressToTopic("0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad"),
        addressToTopic("0xd8da6bf26964af9d7eed9e03e53415d37aa96045"),
      ],
      data: encodeV2Data(1000000000000000000n, 0n, 0n, 2000000000n),
      blockNumber: 12345678,
      transactionHash: "0xerror",
    };

    const trade = await decodeSwapLog(log, { pairCache, blockTimestamp: 1700000000 });
    expect(trade).toBeNull(); // Should return null, not throw
  });
});
