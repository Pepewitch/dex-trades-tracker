/**
 * Tests for the TradePublisher.
 *
 * Verifies that the publisher correctly:
 * 1. Publishes trades to Redis Pub/Sub channels
 * 2. Adds trades to Redis sorted sets
 * 3. Trims sorted sets to the max size
 * 4. Buffers trades for PostgreSQL batch inserts
 * 5. Handles shutdown gracefully
 *
 * All Redis and DB operations are mocked to avoid external dependencies.
 */

import { describe, test, expect, mock, beforeEach } from "bun:test";
import { TradePublisher } from "../src/common/publisher";
import type { UnifiedTrade } from "../src/types";

// ----- Mock Redis client -----

/**
 * Creates a mock Redis client with the minimum interface needed by the publisher.
 * All methods are mocked to track calls without actual Redis connections.
 */
function createMockRedis() {
  return {
    publish: mock(async (_channel: string, _message: string) => 1),
    zadd: mock(async (..._args: any[]) => 1),
    zremrangebyrank: mock(async (..._args: any[]) => 0),
    disconnect: mock(() => {}),
  } as any;
}

// ----- Test fixture: sample trade -----

function createSampleTrade(overrides?: Partial<UnifiedTrade>): UnifiedTrade {
  return {
    id: "pub-test-001",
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
    ...overrides,
  };
}

// ----- Tests -----

describe("TradePublisher - Redis Publishing", () => {
  test("publishes trade to correct Pub/Sub channel", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    const trade = createSampleTrade();
    await publisher.publish(trade);

    // Should publish to trades:{chain} channel
    expect(redis.publish).toHaveBeenCalledTimes(1);
    const [channel, message] = redis.publish.mock.calls[0];
    expect(channel).toBe("trades:base");
    expect(JSON.parse(message)).toEqual(trade);
  });

  test("publishes Solana trades to solana channel", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    const trade = createSampleTrade({ chain: "solana", dex: "jupiter" });
    await publisher.publish(trade);

    const [channel] = redis.publish.mock.calls[0];
    expect(channel).toBe("trades:solana");
  });

  test("adds trade to sorted set with timestamp as score", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    const trade = createSampleTrade();
    await publisher.publish(trade);

    // Should call zadd with key, score (timestamp), and serialized trade
    expect(redis.zadd).toHaveBeenCalledTimes(1);
    const [key, score, value] = redis.zadd.mock.calls[0];
    expect(key).toBe("recent:base");
    expect(score).toBe(trade.timestamp);
    expect(JSON.parse(value)).toEqual(trade);
  });

  test("trims sorted set after adding", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    const trade = createSampleTrade();
    await publisher.publish(trade);

    // Should call zremrangebyrank to keep only latest 500
    expect(redis.zremrangebyrank).toHaveBeenCalledTimes(1);
    const [key, start, end] = redis.zremrangebyrank.mock.calls[0];
    expect(key).toBe("recent:base");
    expect(start).toBe(0);
    expect(end).toBe(-501); // -(MAX_RECENT_TRADES + 1)
  });
});

describe("TradePublisher - Buffering", () => {
  test("buffers trades for batch PostgreSQL insert", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    const trade1 = createSampleTrade({ id: "buf-001" });
    const trade2 = createSampleTrade({ id: "buf-002" });
    const trade3 = createSampleTrade({ id: "buf-003" });

    await publisher.publish(trade1);
    await publisher.publish(trade2);
    await publisher.publish(trade3);

    expect(publisher.bufferSize).toBe(3);
  });

  test("flush clears the buffer (without DB client)", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    await publisher.publish(createSampleTrade({ id: "flush-001" }));
    await publisher.publish(createSampleTrade({ id: "flush-002" }));

    expect(publisher.bufferSize).toBe(2);

    // Flush without a DB client — should clear buffer silently
    await publisher.flush();
    expect(publisher.bufferSize).toBe(0);
  });

  test("flush does nothing when buffer is empty", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    // Should not throw
    await publisher.flush();
    expect(publisher.bufferSize).toBe(0);
  });
});

describe("TradePublisher - Shutdown", () => {
  test("shutdown stops accepting new trades", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    // Publish a trade before shutdown
    await publisher.publish(createSampleTrade({ id: "pre-shutdown" }));
    expect(publisher.bufferSize).toBe(1);

    // Shutdown
    await publisher.shutdown();

    // Publishing after shutdown should be a no-op
    await publisher.publish(createSampleTrade({ id: "post-shutdown" }));
    // Buffer should be 0 because shutdown called flush, and post-shutdown publish was skipped
    expect(publisher.bufferSize).toBe(0);
  });

  test("shutdown performs final flush", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    await publisher.publish(createSampleTrade({ id: "final-001" }));
    await publisher.publish(createSampleTrade({ id: "final-002" }));
    expect(publisher.bufferSize).toBe(2);

    await publisher.shutdown();
    // Buffer should be empty after shutdown's final flush
    expect(publisher.bufferSize).toBe(0);
  });
});

describe("TradePublisher - Multiple Trades", () => {
  test("publishes multiple trades to different channels", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    const baseTrade = createSampleTrade({ chain: "base" });
    const solanaTrade = createSampleTrade({
      chain: "solana",
      dex: "jupiter",
      id: "multi-002",
    });

    await publisher.publish(baseTrade);
    await publisher.publish(solanaTrade);

    expect(redis.publish).toHaveBeenCalledTimes(2);

    const channels = redis.publish.mock.calls.map((call: any[]) => call[0]);
    expect(channels).toContain("trades:base");
    expect(channels).toContain("trades:solana");
  });
});

describe("TradePublisher - Retry & Drop", () => {
  test("retries flush on failure and re-buffers trades", async () => {
    const redis = createMockRedis();
    let insertCallCount = 0;
    const mockDb = {
      insert: () => ({
        values: () => {
          insertCallCount++;
          if (insertCallCount <= 1) {
            throw new Error("DB error");
          }
          return Promise.resolve();
        },
      }),
    } as any;
    const publisher = new TradePublisher(redis, mockDb);

    await publisher.publish(createSampleTrade({ id: "retry-001" }));
    expect(publisher.bufferSize).toBe(1);

    // First flush fails, trades should be re-buffered
    await publisher.flush();
    expect(publisher.bufferSize).toBe(1);

    // Second flush succeeds
    await publisher.flush();
    expect(publisher.bufferSize).toBe(0);
  });

  test("drops batch after MAX_RETRIES consecutive failures", async () => {
    const redis = createMockRedis();
    const mockDb = {
      insert: () => ({
        values: () => {
          throw new Error("persistent DB error");
        },
      }),
    } as any;
    const publisher = new TradePublisher(redis, mockDb);

    await publisher.publish(createSampleTrade({ id: "drop-001" }));

    // Fail 3 times (MAX_RETRIES)
    await publisher.flush(); // fail 1 - re-buffer
    expect(publisher.bufferSize).toBe(1);
    await publisher.flush(); // fail 2 - re-buffer
    expect(publisher.bufferSize).toBe(1);
    await publisher.flush(); // fail 3 - dropped
    expect(publisher.bufferSize).toBe(0);
  });
});

describe("TradePublisher - Deduplication", () => {
  test("skips duplicate trade IDs", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    const trade = createSampleTrade({ id: "dedup-001" });
    await publisher.publish(trade);
    await publisher.publish(trade); // same ID

    // Should only have published once to Redis
    expect(redis.publish).toHaveBeenCalledTimes(1);
    expect(publisher.bufferSize).toBe(1);
  });
});

describe("TradePublisher - High Water Mark", () => {
  test("flushes immediately when buffer exceeds high water mark", async () => {
    const redis = createMockRedis();
    const publisher = new TradePublisher(redis, null);

    // Publish 5000 trades (HIGH_WATER_MARK)
    for (let i = 0; i < 5000; i++) {
      await publisher.publish(createSampleTrade({ id: `hwm-${i}` }));
    }

    // Buffer should be empty because HWM triggered flush
    expect(publisher.bufferSize).toBe(0);
  });
});
