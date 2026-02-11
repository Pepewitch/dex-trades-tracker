/**
 * Tests for the useTradeStore zustand store.
 *
 * Verifies the core state management logic:
 * - addTrade: Prepends trades and enforces the 500-item ring buffer cap
 * - addTrades: Bulk hydration of trades
 * - updateCandle: Upserts candles (updates existing or appends new)
 * - setSelectedChain: Changes the active chain filter
 * - filteredTrades: Returns correctly filtered trade subsets
 *
 * These tests operate directly on the zustand store without rendering
 * React components, making them fast and deterministic.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import { useTradeStore } from "../hooks/useTradeStore";
import type { UnifiedTrade, OHLCVCandle } from "@trade-monitor/shared";

/**
 * Factory to create a mock UnifiedTrade with sensible defaults.
 * Overrides can be passed to customize specific fields.
 */
function createMockTrade(overrides: Partial<UnifiedTrade> = {}): UnifiedTrade {
  return {
    id: `trade-${Math.random().toString(36).slice(2, 8)}`,
    chain: "base",
    dex: "uniswap_v2",
    type: "buy",
    txHash: "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
    blockNumber: 12345678,
    timestamp: Date.now(),
    maker: "0x1234567890abcdef1234567890abcdef12345678",
    tokenIn: {
      address: "0x4200000000000000000000000000000000000006",
      symbol: "WETH",
      decimals: 18,
      amount: "1000000000000000000",
    },
    tokenOut: {
      address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      symbol: "USDC",
      decimals: 6,
      amount: "2500000000",
    },
    poolAddress: "0xpool1234567890abcdef1234567890abcdef12345678",
    ...overrides,
  };
}

/**
 * Factory to create a mock OHLCVCandle with sensible defaults.
 */
function createMockCandle(overrides: Partial<OHLCVCandle> = {}): OHLCVCandle {
  return {
    pair: "WETH/USDC",
    interval: "1m",
    time: 1700000000,
    open: 2500,
    high: 2550,
    low: 2480,
    close: 2520,
    volume: 100000,
    tradeCount: 42,
    ...overrides,
  };
}

describe("useTradeStore", () => {
  // Reset store state before each test to ensure isolation
  beforeEach(() => {
    useTradeStore.setState({
      trades: [],
      candles: [],
      historicalCandles: {},
      selectedChain: null,
      tokenPairs: {},
      nativePrices: {},
      selectedToken: null,
    });
  });

  // ── addTrade ──────────────────────────────────────────────────────────

  describe("addTrade", () => {
    it("should add a trade to the beginning of the array", () => {
      const trade1 = createMockTrade({ id: "trade-1" });
      const trade2 = createMockTrade({ id: "trade-2" });

      useTradeStore.getState().addTrade(trade1);
      useTradeStore.getState().addTrade(trade2);

      const { trades } = useTradeStore.getState();
      expect(trades).toHaveLength(2);
      // trade2 was added last, so it should be first (newest first)
      expect(trades[0].id).toBe("trade-2");
      expect(trades[1].id).toBe("trade-1");
    });

    it("should cap the trades array at 500 entries (ring buffer)", () => {
      // Fill the store with 500 trades
      for (let i = 0; i < 500; i++) {
        useTradeStore.getState().addTrade(createMockTrade({ id: `trade-${i}` }));
      }
      expect(useTradeStore.getState().trades).toHaveLength(500);

      // Adding one more should still result in 500
      useTradeStore.getState().addTrade(createMockTrade({ id: "trade-overflow" }));
      const { trades } = useTradeStore.getState();
      expect(trades).toHaveLength(500);

      // The newest trade should be first
      expect(trades[0].id).toBe("trade-overflow");

      // The oldest trade (trade-0) should have been dropped
      expect(trades.find((t) => t.id === "trade-0")).toBeUndefined();
    });
  });

  // ── addTrades (bulk hydration) ────────────────────────────────────────

  describe("addTrades", () => {
    it("should bulk-add trades to the store", () => {
      const trades = [
        createMockTrade({ id: "hydrate-1" }),
        createMockTrade({ id: "hydrate-2" }),
        createMockTrade({ id: "hydrate-3" }),
      ];

      useTradeStore.getState().addTrades(trades);
      const { trades: stored } = useTradeStore.getState();

      expect(stored).toHaveLength(3);
      expect(stored[0].id).toBe("hydrate-1");
      expect(stored[2].id).toBe("hydrate-3");
    });

    it("should prepend bulk trades before existing trades", () => {
      useTradeStore.getState().addTrade(createMockTrade({ id: "existing" }));

      const newTrades = [
        createMockTrade({ id: "new-1" }),
        createMockTrade({ id: "new-2" }),
      ];
      useTradeStore.getState().addTrades(newTrades);

      const { trades } = useTradeStore.getState();
      expect(trades).toHaveLength(3);
      // New trades are prepended
      expect(trades[0].id).toBe("new-1");
      expect(trades[1].id).toBe("new-2");
      expect(trades[2].id).toBe("existing");
    });

    it("should cap at 500 after bulk add", () => {
      const manyTrades = Array.from({ length: 600 }, (_, i) =>
        createMockTrade({ id: `bulk-${i}` }),
      );

      useTradeStore.getState().addTrades(manyTrades);
      expect(useTradeStore.getState().trades).toHaveLength(500);
    });
  });

  // ── updateCandle ──────────────────────────────────────────────────────

  describe("updateCandle", () => {
    it("should append a new candle when no candle with the same time exists", () => {
      const candle = createMockCandle({ time: 1700000060 });

      useTradeStore.getState().updateCandle(candle);
      const { candles } = useTradeStore.getState();

      expect(candles).toHaveLength(1);
      expect(candles[0].time).toBe(1700000060);
      expect(candles[0].close).toBe(2520);
    });

    it("should update an existing candle with the same time", () => {
      const candle1 = createMockCandle({ time: 1700000060, close: 2500 });
      const candle2 = createMockCandle({ time: 1700000060, close: 2600 });

      useTradeStore.getState().updateCandle(candle1);
      useTradeStore.getState().updateCandle(candle2);

      const { candles } = useTradeStore.getState();
      expect(candles).toHaveLength(1);
      // Should have the updated close price
      expect(candles[0].close).toBe(2600);
    });

    it("should keep candles sorted by time ascending", () => {
      useTradeStore.getState().updateCandle(createMockCandle({ time: 1700000120 }));
      useTradeStore.getState().updateCandle(createMockCandle({ time: 1700000000 }));
      useTradeStore.getState().updateCandle(createMockCandle({ time: 1700000060 }));

      const { candles } = useTradeStore.getState();
      expect(candles).toHaveLength(3);
      expect(candles[0].time).toBe(1700000000);
      expect(candles[1].time).toBe(1700000060);
      expect(candles[2].time).toBe(1700000120);
    });
  });

  // ── setSelectedChain ──────────────────────────────────────────────────

  describe("setSelectedChain", () => {
    it("should set the selected chain", () => {
      useTradeStore.getState().setSelectedChain("solana");
      expect(useTradeStore.getState().selectedChain).toBe("solana");
    });

    it("should set to null for 'all chains'", () => {
      useTradeStore.getState().setSelectedChain("base");
      useTradeStore.getState().setSelectedChain(null);
      expect(useTradeStore.getState().selectedChain).toBeNull();
    });
  });

  // ── filteredTrades ────────────────────────────────────────────────────

  describe("filteredTrades", () => {
    it("should return all trades when selectedChain is null", () => {
      useTradeStore.getState().addTrade(createMockTrade({ chain: "solana" }));
      useTradeStore.getState().addTrade(createMockTrade({ chain: "base" }));

      useTradeStore.getState().setSelectedChain(null);
      const filtered = useTradeStore.getState().filteredTrades();

      expect(filtered).toHaveLength(2);
    });

    it("should return only trades matching the selected chain", () => {
      useTradeStore.getState().addTrade(createMockTrade({ chain: "solana", id: "sol-1" }));
      useTradeStore.getState().addTrade(createMockTrade({ chain: "base", id: "base-1" }));
      useTradeStore.getState().addTrade(createMockTrade({ chain: "solana", id: "sol-2" }));

      useTradeStore.getState().setSelectedChain("solana");
      const filtered = useTradeStore.getState().filteredTrades();

      expect(filtered).toHaveLength(2);
      expect(filtered.every((t) => t.chain === "solana")).toBe(true);
    });

    it("should return empty array when no trades match the selected chain", () => {
      useTradeStore.getState().addTrade(createMockTrade({ chain: "base" }));

      useTradeStore.getState().setSelectedChain("solana");
      const filtered = useTradeStore.getState().filteredTrades();

      expect(filtered).toHaveLength(0);
    });
  });

  // ── nativePrices ──────────────────────────────────────────────────────

  describe("nativePrices", () => {
    it("should derive native USD price from stablecoin→native trade", () => {
      // USDC → WETH trade on base: 3000 USDC for 1 WETH → WETH = $3000
      const trade = createMockTrade({
        id: "native-price-1",
        chain: "base",
        tokenIn: {
          address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          symbol: "USDC",
          decimals: 6,
          amount: "3000000000", // 3000 USDC
        },
        tokenOut: {
          address: "0x4200000000000000000000000000000000000006",
          symbol: "WETH",
          decimals: 18,
          amount: "1000000000000000000", // 1 WETH
        },
      });

      useTradeStore.getState().addTrade(trade);
      const { nativePrices } = useTradeStore.getState();
      expect(nativePrices.base).toBe(3000);
    });

    it("should price tokens via native price when available", () => {
      // First establish native price
      useTradeStore.getState().addTrade(createMockTrade({
        id: "native-setup",
        chain: "base",
        tokenIn: {
          address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          symbol: "USDC",
          decimals: 6,
          amount: "2000000000", // 2000 USDC
        },
        tokenOut: {
          address: "0x4200000000000000000000000000000000000006",
          symbol: "WETH",
          decimals: 18,
          amount: "1000000000000000000", // 1 WETH
        },
      }));

      // Now trade WETH → token
      useTradeStore.getState().addTrade(createMockTrade({
        id: "native-via",
        chain: "base",
        tokenIn: {
          address: "0x4200000000000000000000000000000000000006",
          symbol: "WETH",
          decimals: 18,
          amount: "1000000000000000000", // 1 WETH
        },
        tokenOut: {
          address: "0xdeadbeef1234567890abcdef1234567890abcdef",
          symbol: "TOKEN",
          decimals: 18,
          amount: "100000000000000000000", // 100 TOKEN
        },
      }));

      const { tokenPairs } = useTradeStore.getState();
      const pair = tokenPairs["0xdeadbeef1234567890abcdef1234567890abcdef"];
      expect(pair).toBeDefined();
      // Price = (1 WETH / 100 TOKEN) * $2000 = $20
      expect(pair.latestPrice).toBeCloseTo(20, 0);
    });
  });

  // ── sortedTokenPairs ──────────────────────────────────────────────────

  describe("sortedTokenPairs", () => {
    it("should return pairs sorted by volume descending", () => {
      // Add trades that create two token pairs with different volumes
      useTradeStore.getState().addTrade(createMockTrade({
        id: "vol-small",
        chain: "base",
        tokenIn: {
          address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          symbol: "USDC",
          decimals: 6,
          amount: "100000000", // 100 USDC
        },
        tokenOut: {
          address: "0xtoken_a",
          symbol: "A",
          decimals: 18,
          amount: "1000000000000000000",
        },
      }));

      useTradeStore.getState().addTrade(createMockTrade({
        id: "vol-large",
        chain: "base",
        tokenIn: {
          address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          symbol: "USDC",
          decimals: 6,
          amount: "5000000000", // 5000 USDC
        },
        tokenOut: {
          address: "0xtoken_b",
          symbol: "B",
          decimals: 18,
          amount: "1000000000000000000",
        },
      }));

      const sorted = useTradeStore.getState().sortedTokenPairs();
      expect(sorted.length).toBeGreaterThanOrEqual(2);
      // Higher volume first
      expect(sorted[0].volume).toBeGreaterThanOrEqual(sorted[1].volume);
    });

    it("should filter by selectedChain", () => {
      useTradeStore.getState().addTrade(createMockTrade({
        id: "chain-base",
        chain: "base",
        tokenIn: {
          address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          symbol: "USDC",
          decimals: 6,
          amount: "1000000",
        },
        tokenOut: {
          address: "0xtoken_base",
          symbol: "BASE_TOKEN",
          decimals: 18,
          amount: "1000000000000000000",
        },
      }));

      useTradeStore.getState().setSelectedChain("solana");
      const sorted = useTradeStore.getState().sortedTokenPairs();
      // No solana trades, so should be empty (or only have solana pairs)
      expect(sorted.every(p => p.chain === "solana")).toBe(true);
    });
  });

  // ── loadHistoricalCandles ─────────────────────────────────────────────

  describe("loadHistoricalCandles", () => {
    it("should store candles keyed by pair:interval", () => {
      const candles = [
        createMockCandle({ pair: "0xtoken", interval: "5m", time: 1700000000 }),
        createMockCandle({ pair: "0xtoken", interval: "5m", time: 1700000300 }),
      ];

      useTradeStore.getState().loadHistoricalCandles("0xtoken", "5m", candles);

      const { historicalCandles } = useTradeStore.getState();
      expect(historicalCandles["0xtoken:5m"]).toHaveLength(2);
      expect(historicalCandles["0xtoken:1m"]).toBeUndefined();
    });
  });

  // ── edge cases ────────────────────────────────────────────────────────

  describe("edge cases", () => {
    it("should handle NaN/zero amount trades gracefully", () => {
      const trade = createMockTrade({
        id: "zero-amt",
        tokenIn: {
          address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          symbol: "USDC",
          decimals: 6,
          amount: "0",
        },
        tokenOut: {
          address: "0xtoken",
          symbol: "TOKEN",
          decimals: 18,
          amount: "1000000000000000000",
        },
      });

      // Should not throw
      useTradeStore.getState().addTrade(trade);
      const { trades } = useTradeStore.getState();
      expect(trades.length).toBe(1);
      // Token pair should not be created for zero amount
    });
  });
});
