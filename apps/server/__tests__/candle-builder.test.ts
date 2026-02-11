/**
 * Candle Builder Tests
 *
 * Verifies the CandleBuilder correctly aggregates trades into OHLCV candles:
 * - First trade sets open = high = low = close
 * - Higher price trade updates high
 * - Lower price trade updates low
 * - Each trade updates close to the latest price
 * - Volume accumulates across trades
 * - Trade count increments with each trade
 * - New candle starts when crossing a minute boundary
 * - Non-qualifying trades (not buy trades / tokenIn is not stablecoin) are skipped
 * - Zero-amount trades are skipped
 */

import { describe, it, expect, beforeEach, mock } from "bun:test";
import { CandleBuilder } from "../src/candle-builder";
import type { UnifiedTrade } from "@trade-monitor/shared";

describe("CandleBuilder", () => {
  let builder: CandleBuilder;

  beforeEach(() => {
    builder = new CandleBuilder();
  });

  // -------------------------------------------------------------------------
  // Helper to create a mock buy trade with configurable amounts/timestamps
  // -------------------------------------------------------------------------

  /**
   * Create a mock trade where tokenIn is USDC (stablecoin on Base chain)
   * and tokenOut is some arbitrary token. This is a qualifying "buy" trade.
   *
   * @param opts - Override options for the trade
   */
  function makeBuyTrade(opts: {
    amountIn?: string;
    amountOut?: string;
    decimalsIn?: number;
    decimalsOut?: number;
    timestamp?: number;
    tokenOutAddress?: string;
  } = {}): UnifiedTrade {
    return {
      id: crypto.randomUUID(),
      chain: "base",
      dex: "uniswap_v2",
      type: "buy",
      txHash: "0x" + Math.random().toString(16).slice(2),
      blockNumber: 12345,
      timestamp: opts.timestamp ?? 1700000000000, // Some fixed time in the past
      maker: "0xmaker",
      tokenIn: {
        // USDC on Base — a recognized stablecoin
        address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        symbol: "USDC",
        decimals: opts.decimalsIn ?? 6,
        amount: opts.amountIn ?? "1000000", // 1 USDC by default
      },
      tokenOut: {
        address: opts.tokenOutAddress ?? "0xabcdef1234567890abcdef1234567890abcdef01",
        symbol: "TOKEN",
        decimals: opts.decimalsOut ?? 18,
        amount: opts.amountOut ?? "500000000000000000", // 0.5 TOKEN by default
      },
      poolAddress: "0xpool",
    };
  }

  /**
   * Create a token→token trade (no stablecoin or native on either side — skipped)
   */
  function makeTokenToTokenTrade(): UnifiedTrade {
    return {
      id: crypto.randomUUID(),
      chain: "base",
      dex: "uniswap_v2",
      type: "swap",
      txHash: "0xswap",
      blockNumber: 12345,
      timestamp: 1700000000000,
      maker: "0xmaker",
      tokenIn: {
        address: "0xabcdef1234567890abcdef1234567890abcdef01",
        symbol: "TOKEN_A",
        decimals: 18,
        amount: "1000000000000000000",
      },
      tokenOut: {
        address: "0x1111111111111111111111111111111111111111",
        symbol: "TOKEN_B",
        decimals: 18,
        amount: "2000000000000000000",
      },
      poolAddress: "0xpool",
    };
  }

  // -------------------------------------------------------------------------
  // Basic OHLCV behavior
  // -------------------------------------------------------------------------

  it("should return null for non-qualifying trades (token→token, no quote token)", () => {
    const trade = makeTokenToTokenTrade();
    const result = builder.processTrade(trade);
    expect(result).toBeNull();
  });

  it("should return null for zero amountOut trades", () => {
    const trade = makeBuyTrade({ amountOut: "0" });
    const result = builder.processTrade(trade);
    expect(result).toBeNull();
  });

  it("should return null for zero amountIn trades", () => {
    const trade = makeBuyTrade({ amountIn: "0" });
    const result = builder.processTrade(trade);
    expect(result).toBeNull();
  });

  it("should set open=high=low=close for the first trade", () => {
    // 1 USDC (1e6 base units, 6 decimals) for 0.5 TOKEN (5e17 base units, 18 decimals)
    // Price = 1 / 0.5 = 2.0
    const trade = makeBuyTrade({
      amountIn: "1000000",    // 1 USDC
      amountOut: "500000000000000000", // 0.5 TOKEN
    });

    const candle = builder.processTrade(trade);
    expect(candle).not.toBeNull();
    expect(candle!.open).toBe(2.0);
    expect(candle!.high).toBe(2.0);
    expect(candle!.low).toBe(2.0);
    expect(candle!.close).toBe(2.0);
    expect(candle!.tradeCount).toBe(1);
    expect(candle!.volume).toBe(1.0); // 1 USDC in volume
  });

  it("should update high when a higher price trade arrives", () => {
    const baseTimestamp = 1700000000000; // Within the same 1m bucket

    // First trade: price = 1/0.5 = 2.0
    builder.processTrade(makeBuyTrade({
      amountIn: "1000000",
      amountOut: "500000000000000000",
      timestamp: baseTimestamp,
    }));

    // Second trade: price = 3/1 = 3.0 (higher)
    const candle = builder.processTrade(makeBuyTrade({
      amountIn: "3000000",    // 3 USDC
      amountOut: "1000000000000000000", // 1 TOKEN
      timestamp: baseTimestamp + 5000, // 5 seconds later, same minute
    }));

    expect(candle).not.toBeNull();
    expect(candle!.open).toBe(2.0);   // First trade's price
    expect(candle!.high).toBe(3.0);   // Updated to new high
    expect(candle!.low).toBe(2.0);    // Unchanged
    expect(candle!.close).toBe(3.0);  // Latest price
    expect(candle!.tradeCount).toBe(2);
    expect(candle!.volume).toBe(4.0); // 1 + 3 = 4 USDC total
  });

  it("should update low when a lower price trade arrives", () => {
    const baseTimestamp = 1700000000000;

    // First trade: price = 2.0
    builder.processTrade(makeBuyTrade({
      amountIn: "2000000",
      amountOut: "1000000000000000000",
      timestamp: baseTimestamp,
    }));

    // Second trade: price = 1/1 = 1.0 (lower)
    const candle = builder.processTrade(makeBuyTrade({
      amountIn: "1000000",
      amountOut: "1000000000000000000",
      timestamp: baseTimestamp + 5000,
    }));

    expect(candle).not.toBeNull();
    expect(candle!.open).toBe(2.0);
    expect(candle!.high).toBe(2.0);   // Unchanged
    expect(candle!.low).toBe(1.0);    // Updated to new low
    expect(candle!.close).toBe(1.0);  // Latest price
    expect(candle!.tradeCount).toBe(2);
  });

  it("should always update close to the latest trade price", () => {
    const baseTimestamp = 1700000000000;

    // Trade 1: price = 2.0
    builder.processTrade(makeBuyTrade({
      amountIn: "2000000",
      amountOut: "1000000000000000000",
      timestamp: baseTimestamp,
    }));

    // Trade 2: price = 5.0
    builder.processTrade(makeBuyTrade({
      amountIn: "5000000",
      amountOut: "1000000000000000000",
      timestamp: baseTimestamp + 1000,
    }));

    // Trade 3: price = 3.0
    const candle = builder.processTrade(makeBuyTrade({
      amountIn: "3000000",
      amountOut: "1000000000000000000",
      timestamp: baseTimestamp + 2000,
    }));

    expect(candle).not.toBeNull();
    expect(candle!.open).toBe(2.0);   // First trade
    expect(candle!.high).toBe(5.0);   // Highest
    expect(candle!.low).toBe(2.0);    // Lowest
    expect(candle!.close).toBe(3.0);  // Latest trade
    expect(candle!.tradeCount).toBe(3);
    expect(candle!.volume).toBe(10.0); // 2 + 5 + 3 = 10 USDC
  });

  // -------------------------------------------------------------------------
  // Time bucket boundaries
  // -------------------------------------------------------------------------

  it("should create a new candle when crossing a minute boundary", () => {
    // 1m candle = 60,000 ms
    // First trade at exactly minute boundary
    const minute1 = 1700000040000; // Arbitrary, but within one 1m bucket
    const minute2 = minute1 + 60000; // Next minute

    // Trade in first minute: price = 2.0
    const candle1 = builder.processTrade(makeBuyTrade({
      amountIn: "2000000",
      amountOut: "1000000000000000000",
      timestamp: minute1,
    }));

    // Trade in second minute: price = 5.0 — should start a NEW candle
    const candle2 = builder.processTrade(makeBuyTrade({
      amountIn: "5000000",
      amountOut: "1000000000000000000",
      timestamp: minute2,
    }));

    expect(candle1).not.toBeNull();
    expect(candle2).not.toBeNull();

    // First candle
    expect(candle1!.open).toBe(2.0);
    expect(candle1!.close).toBe(2.0);
    expect(candle1!.tradeCount).toBe(1);

    // Second candle should be a fresh candle with new OHLCV values
    expect(candle2!.open).toBe(5.0);
    expect(candle2!.high).toBe(5.0);
    expect(candle2!.low).toBe(5.0);
    expect(candle2!.close).toBe(5.0);
    expect(candle2!.tradeCount).toBe(1);

    // They should have different time values
    expect(candle1!.time).not.toBe(candle2!.time);
  });

  it("should keep trades within the same minute in the same candle", () => {
    // Pick a timestamp that's clearly within a single 1m bucket
    const baseTime = 1700000040000;

    const c1 = builder.processTrade(makeBuyTrade({
      amountIn: "1000000",
      amountOut: "1000000000000000000",
      timestamp: baseTime,
    }));

    const c2 = builder.processTrade(makeBuyTrade({
      amountIn: "2000000",
      amountOut: "1000000000000000000",
      timestamp: baseTime + 30000, // 30 seconds later, same minute
    }));

    expect(c1).not.toBeNull();
    expect(c2).not.toBeNull();
    // Same time bucket means same candle time
    expect(c1!.time).toBe(c2!.time);
    // Second call should show accumulated values
    expect(c2!.tradeCount).toBe(2);
  });

  // -------------------------------------------------------------------------
  // Pair identifier
  // -------------------------------------------------------------------------

  it("should use tokenOut address as the pair identifier", () => {
    const tokenAddress = "0xdeadbeef1234567890abcdef1234567890abcdef";
    const trade = makeBuyTrade({ tokenOutAddress: tokenAddress });
    const candle = builder.processTrade(trade);

    expect(candle).not.toBeNull();
    expect(candle!.pair).toBe(tokenAddress);
  });

  it("should maintain separate candles for different pairs", () => {
    const baseTimestamp = 1700000000000;

    const candle1 = builder.processTrade(makeBuyTrade({
      tokenOutAddress: "0xtoken_a",
      amountIn: "1000000",
      amountOut: "1000000000000000000",
      timestamp: baseTimestamp,
    }));

    const candle2 = builder.processTrade(makeBuyTrade({
      tokenOutAddress: "0xtoken_b",
      amountIn: "5000000",
      amountOut: "1000000000000000000",
      timestamp: baseTimestamp,
    }));

    expect(candle1).not.toBeNull();
    expect(candle2).not.toBeNull();
    expect(candle1!.pair).toBe("0xtoken_a");
    expect(candle2!.pair).toBe("0xtoken_b");
    // Each should be independent with their own prices
    expect(candle1!.open).toBe(1.0);
    expect(candle2!.open).toBe(5.0);
  });

  // -------------------------------------------------------------------------
  // getCurrentCandle / getAllCandles
  // -------------------------------------------------------------------------

  it("should return undefined for getCurrentCandle when no trades exist", () => {
    const result = builder.getCurrentCandle("0xnonexistent", "1m");
    expect(result).toBeUndefined();
  });

  it("should return the current candle via getCurrentCandle", () => {
    const trade = makeBuyTrade({ tokenOutAddress: "0xmytoken" });
    builder.processTrade(trade);

    const candle = builder.getCurrentCandle("0xmytoken", "1m");
    expect(candle).not.toBeUndefined();
    expect(candle!.pair).toBe("0xmytoken");
  });

  it("should return all candles via getAllCandles", () => {
    const baseTimestamp = 1700000000000;

    builder.processTrade(makeBuyTrade({
      tokenOutAddress: "0xtoken_a",
      timestamp: baseTimestamp,
    }));
    builder.processTrade(makeBuyTrade({
      tokenOutAddress: "0xtoken_b",
      timestamp: baseTimestamp,
    }));

    const allCandles = builder.getAllCandles();
    expect(allCandles).toHaveLength(2);

    const pairs = allCandles.map((c) => c.pair).sort();
    expect(pairs).toEqual(["0xtoken_a", "0xtoken_b"]);
  });

  // -------------------------------------------------------------------------
  // Solana chain support
  // -------------------------------------------------------------------------

  it("should skip native→token trades when no native USD price exists", () => {
    const trade: UnifiedTrade = {
      id: crypto.randomUUID(),
      chain: "solana",
      dex: "raydium_amm_v4",
      type: "buy",
      txHash: "abc123",
      blockNumber: 200000,
      timestamp: 1700000000000,
      maker: "solanamker",
      tokenIn: {
        address: "So11111111111111111111111111111111111111112",
        symbol: "SOL",
        decimals: 9,
        amount: "1000000000", // 1 SOL
      },
      tokenOut: {
        address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        symbol: "BONK",
        decimals: 5,
        amount: "10000000000", // 100,000 BONK
      },
      poolAddress: "solpool",
    };

    // No SOL/USD price established yet → should be skipped
    const candle = builder.processTrade(trade);
    expect(candle).toBeNull();
  });

  it("should process native→token trades in USD after establishing native price", () => {
    // First: establish SOL/USD price via a USDC → SOL trade
    // 200 USDC for 1 SOL → SOL = $200
    const priceSetTrade: UnifiedTrade = {
      id: crypto.randomUUID(),
      chain: "solana",
      dex: "raydium_amm_v4",
      type: "buy",
      txHash: "price-set",
      blockNumber: 199999,
      timestamp: 1700000000000,
      maker: "solanamker",
      tokenIn: {
        address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC on Solana
        symbol: "USDC",
        decimals: 6,
        amount: "200000000", // 200 USDC
      },
      tokenOut: {
        address: "So11111111111111111111111111111111111111112",
        symbol: "SOL",
        decimals: 9,
        amount: "1000000000", // 1 SOL
      },
      poolAddress: "solpool",
    };
    builder.processTrade(priceSetTrade);
    expect(builder.getNativeUsdPrice("solana")).toBe(200);

    // Now: SOL → BONK trade (1 SOL for 100,000 BONK)
    const trade: UnifiedTrade = {
      id: crypto.randomUUID(),
      chain: "solana",
      dex: "raydium_amm_v4",
      type: "buy",
      txHash: "abc123",
      blockNumber: 200000,
      timestamp: 1700000000000,
      maker: "solanamker",
      tokenIn: {
        address: "So11111111111111111111111111111111111111112",
        symbol: "SOL",
        decimals: 9,
        amount: "1000000000", // 1 SOL
      },
      tokenOut: {
        address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        symbol: "BONK",
        decimals: 5,
        amount: "10000000000", // 100,000 BONK
      },
      poolAddress: "solpool",
    };

    const candle = builder.processTrade(trade);
    expect(candle).not.toBeNull();
    // Price = (1 SOL / 100,000 BONK) * $200/SOL = $0.002
    expect(candle!.open).toBeCloseTo(0.002, 8);
    // Volume = 1 SOL * $200 = $200
    expect(candle!.volume).toBe(200);
  });

  // -------------------------------------------------------------------------
  // clear
  // -------------------------------------------------------------------------

  it("should clear all candles", () => {
    builder.processTrade(makeBuyTrade({ tokenOutAddress: "0xtoken" }));
    expect(builder.getAllCandles()).toHaveLength(1);

    builder.clear();
    expect(builder.getAllCandles()).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // flushToDb
  // -------------------------------------------------------------------------

  describe("flushToDb", () => {
    it("should not call insert when no candles exist", async () => {
      const mockInsert = mock(() => ({ values: mock(() => ({ onConflictDoUpdate: mock(async () => {}) })) }));
      const mockDb = { insert: mockInsert } as any;

      await builder.flushToDb(mockDb);
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it("should call insert with candle data when candles exist", async () => {
      // Process a trade first to create a candle
      builder.processTrade(makeBuyTrade({ amountIn: "1000000", amountOut: "500000000000000000" }));

      const onConflictDoUpdate = mock(async () => {});
      const values = mock(() => ({ onConflictDoUpdate }));
      const mockInsert = mock(() => ({ values }));
      const mockDb = { insert: mockInsert } as any;

      await builder.flushToDb(mockDb);
      expect(mockInsert).toHaveBeenCalledTimes(1);
      expect(values).toHaveBeenCalledTimes(1);
      expect(onConflictDoUpdate).toHaveBeenCalledTimes(1);
    });

    it("should handle flush failure gracefully", async () => {
      builder.processTrade(makeBuyTrade({ amountIn: "1000000", amountOut: "500000000000000000" }));

      const mockDb = {
        insert: () => ({
          values: () => ({
            onConflictDoUpdate: async () => { throw new Error("DB error"); },
          }),
        }),
      } as any;

      // Should throw the error
      expect(builder.flushToDb(mockDb)).rejects.toThrow("DB error");
    });
  });
});
