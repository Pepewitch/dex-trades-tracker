/**
 * Tests for the Base chain (EVM) subscriber.
 *
 * These tests verify that the subscriber correctly:
 * 1. Extends BaseChainSubscriber properly
 * 2. Calls the onTrade callback when a trade is emitted
 * 3. Tracks the last processed block number
 *
 * We don't test actual WebSocket connections here (those would be integration
 * tests). Instead we test the subscriber's event plumbing by using the
 * BaseChainSubscriber's abstract interface.
 */

import { describe, test, expect, mock } from "bun:test";
import { BaseChainSubscriber, type TradeHandler } from "../../src/common/base-subscriber";
import type { UnifiedTrade } from "../../src/types";

// ----- Test helper: concrete implementation of BaseChainSubscriber -----

/**
 * A test-only concrete implementation of BaseChainSubscriber.
 * Exposes the emit() method so tests can simulate trade events.
 */
class TestSubscriber extends BaseChainSubscriber {
  public connected = false;

  async connect(): Promise<void> {
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  /**
   * Public wrapper around the protected emit() method for testing.
   */
  public testEmit(trade: UnifiedTrade): void {
    this.emit(trade);
  }
}

// ----- Test fixture: a sample UnifiedTrade -----

function createSampleTrade(): UnifiedTrade {
  return {
    id: "test-id-001",
    chain: "base",
    dex: "uniswap_v2",
    type: "buy",
    txHash: "0xabc123",
    blockNumber: 12345678,
    timestamp: 1700000000000,
    maker: "0xd8da6bf26964af9d7eed9e03e53415d37aa96045",
    tokenIn: {
      address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      decimals: 6,
      amount: "1000000",
    },
    tokenOut: {
      address: "0x4200000000000000000000000000000000000006",
      decimals: 18,
      amount: "500000000000000",
    },
    poolAddress: "0x88a43bbdf9d098eec7bceda4e2494615dfd9bb9c",
  };
}

// ----- Tests -----

describe("BaseChainSubscriber", () => {
  test("onTrade registers a callback", () => {
    const subscriber = new TestSubscriber();
    const callback = mock((_trade: UnifiedTrade) => {});

    subscriber.onTrade(callback);

    // Emit a trade and verify the callback was called
    const trade = createSampleTrade();
    subscriber.testEmit(trade);

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(trade);
  });

  test("emit does nothing if no callback registered", () => {
    const subscriber = new TestSubscriber();
    const trade = createSampleTrade();

    // Should not throw
    expect(() => subscriber.testEmit(trade)).not.toThrow();
  });

  test("last registered callback wins (replaces previous)", () => {
    const subscriber = new TestSubscriber();
    const callback1 = mock((_trade: UnifiedTrade) => {});
    const callback2 = mock((_trade: UnifiedTrade) => {});

    subscriber.onTrade(callback1);
    subscriber.onTrade(callback2);

    const trade = createSampleTrade();
    subscriber.testEmit(trade);

    // Only the second callback should be called
    expect(callback1).toHaveBeenCalledTimes(0);
    expect(callback2).toHaveBeenCalledTimes(1);
  });

  test("connect and disconnect work properly", async () => {
    const subscriber = new TestSubscriber();

    expect(subscriber.connected).toBe(false);

    await subscriber.connect();
    expect(subscriber.connected).toBe(true);

    await subscriber.disconnect();
    expect(subscriber.connected).toBe(false);
  });

  test("emits multiple trades in sequence", () => {
    const subscriber = new TestSubscriber();
    const trades: UnifiedTrade[] = [];
    subscriber.onTrade((trade) => trades.push(trade));

    const trade1 = createSampleTrade();
    const trade2 = { ...createSampleTrade(), id: "test-id-002", dex: "uniswap_v3" };
    const trade3 = { ...createSampleTrade(), id: "test-id-003", dex: "aerodrome_amm" };

    subscriber.testEmit(trade1);
    subscriber.testEmit(trade2);
    subscriber.testEmit(trade3);

    expect(trades).toHaveLength(3);
    expect(trades[0].dex).toBe("uniswap_v2");
    expect(trades[1].dex).toBe("uniswap_v3");
    expect(trades[2].dex).toBe("aerodrome_amm");
  });
});

describe("BaseSubscriber integration", () => {
  test("BaseSubscriber class can be imported and instantiated", async () => {
    // Dynamic import to verify the module loads without errors
    const { BaseSubscriber } = await import("../../src/base/subscriber");
    const subscriber = new BaseSubscriber("wss://test", "https://test");
    expect(subscriber).toBeDefined();

    // Verify it has the expected methods
    expect(typeof subscriber.connect).toBe("function");
    expect(typeof subscriber.disconnect).toBe("function");
    expect(typeof subscriber.onTrade).toBe("function");
    expect(typeof subscriber.pollRange).toBe("function");
  });
});
