/**
 * Tests for the Solana chain subscriber.
 *
 * These tests verify the subscriber's event plumbing and integration with
 * the BaseChainSubscriber abstract class. Actual WebSocket connections are
 * not tested here (those would be integration tests).
 *
 * Test coverage:
 * - SolanaSubscriber can be instantiated
 * - Has the correct interface methods
 * - Trade callback registration works
 * - Multiple trade emission works
 */

import { describe, test, expect, mock } from "bun:test";
import { BaseChainSubscriber } from "../../src/common/base-subscriber";
import type { UnifiedTrade } from "../../src/types";

// ----- Test helper: concrete Solana-like subscriber for unit testing -----

/**
 * Test-only subscriber that extends BaseChainSubscriber.
 * Simulates the SolanaSubscriber without requiring a real Solana connection.
 */
class MockSolanaSubscriber extends BaseChainSubscriber {
  public connected = false;
  public subscriptionCount = 0;

  async connect(): Promise<void> {
    this.connected = true;
    // Simulate subscribing to multiple DEX programs
    this.subscriptionCount = 10; // 10 DEX programs
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.subscriptionCount = 0;
  }

  /**
   * Simulate receiving a decoded trade (public wrapper for emit).
   */
  public simulateTrade(trade: UnifiedTrade): void {
    this.emit(trade);
  }
}

// ----- Test fixture: sample Solana trade -----

function createSampleSolanaTrade(): UnifiedTrade {
  return {
    id: "sol-test-001",
    chain: "solana",
    dex: "jupiter",
    type: "buy",
    txHash: "5xJupiterSwap123",
    blockNumber: 250000000,
    timestamp: 1700000000000,
    maker: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
    tokenIn: {
      address: "So11111111111111111111111111111111111111112",
      decimals: 9,
      amount: "1000000000",
    },
    tokenOut: {
      address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      decimals: 6,
      amount: "150000000",
    },
    poolAddress: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  };
}

// ----- Tests -----

describe("SolanaSubscriber (mock)", () => {
  test("can be instantiated and connected", async () => {
    const subscriber = new MockSolanaSubscriber();

    expect(subscriber.connected).toBe(false);

    await subscriber.connect();
    expect(subscriber.connected).toBe(true);
    expect(subscriber.subscriptionCount).toBe(10);

    await subscriber.disconnect();
    expect(subscriber.connected).toBe(false);
    expect(subscriber.subscriptionCount).toBe(0);
  });

  test("emits trades via onTrade callback", () => {
    const subscriber = new MockSolanaSubscriber();
    const callback = mock((_trade: UnifiedTrade) => {});

    subscriber.onTrade(callback);

    const trade = createSampleSolanaTrade();
    subscriber.simulateTrade(trade);

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(trade);
  });

  test("emits multiple trades from different DEXes", () => {
    const subscriber = new MockSolanaSubscriber();
    const trades: UnifiedTrade[] = [];
    subscriber.onTrade((trade) => trades.push(trade));

    // Simulate trades from different DEXes
    const jupiterTrade = createSampleSolanaTrade();
    const raydiumTrade = {
      ...createSampleSolanaTrade(),
      id: "sol-test-002",
      dex: "raydium_amm_v4",
    };
    const orcaTrade = {
      ...createSampleSolanaTrade(),
      id: "sol-test-003",
      dex: "orca_whirlpool",
    };

    subscriber.simulateTrade(jupiterTrade);
    subscriber.simulateTrade(raydiumTrade);
    subscriber.simulateTrade(orcaTrade);

    expect(trades).toHaveLength(3);
    expect(trades[0].dex).toBe("jupiter");
    expect(trades[1].dex).toBe("raydium_amm_v4");
    expect(trades[2].dex).toBe("orca_whirlpool");
  });

  test("does not throw when emitting without callback", () => {
    const subscriber = new MockSolanaSubscriber();
    const trade = createSampleSolanaTrade();

    // Should not throw even without a registered callback
    expect(() => subscriber.simulateTrade(trade)).not.toThrow();
  });
});

describe("SolanaSubscriber class import", () => {
  test("SolanaSubscriber class can be imported and instantiated", async () => {
    // Dynamic import to verify the module loads without errors
    const { SolanaSubscriber } = await import("../../src/solana/subscriber");
    const subscriber = new SolanaSubscriber("https://test-rpc", "wss://test-ws");
    expect(subscriber).toBeDefined();

    // Verify it has the expected methods
    expect(typeof subscriber.connect).toBe("function");
    expect(typeof subscriber.disconnect).toBe("function");
    expect(typeof subscriber.onTrade).toBe("function");
  });
});
