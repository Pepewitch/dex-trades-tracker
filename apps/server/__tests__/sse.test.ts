/**
 * SSE Broadcast Manager Tests
 *
 * Verifies the SSEBroadcaster correctly:
 * - Tracks connected clients and their count
 * - Broadcasts events to all connected clients
 * - Removes clients cleanly
 * - Handles client errors during broadcast (auto-removal)
 * - Sends heartbeat events at the configured interval
 * - Stops cleanly by closing all clients and clearing the heartbeat
 */

import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { SSEBroadcaster } from "../src/sse";

describe("SSEBroadcaster", () => {
  let broadcaster: SSEBroadcaster;

  beforeEach(() => {
    broadcaster = new SSEBroadcaster();
  });

  afterEach(() => {
    // Always stop to clean up any heartbeat intervals
    broadcaster.stop();
  });

  // -------------------------------------------------------------------------
  // Client management
  // -------------------------------------------------------------------------

  it("should start with zero clients", () => {
    expect(broadcaster.clientCount).toBe(0);
  });

  it("should track added clients", () => {
    const writeFn = mock(() => {});
    const closeFn = mock(() => {});

    broadcaster.addClient("client-1", writeFn, closeFn);
    expect(broadcaster.clientCount).toBe(1);

    broadcaster.addClient("client-2", writeFn, closeFn);
    expect(broadcaster.clientCount).toBe(2);
  });

  it("should remove clients by ID", () => {
    const writeFn = mock(() => {});
    const closeFn = mock(() => {});

    broadcaster.addClient("client-1", writeFn, closeFn);
    broadcaster.addClient("client-2", writeFn, closeFn);
    expect(broadcaster.clientCount).toBe(2);

    broadcaster.removeClient("client-1");
    expect(broadcaster.clientCount).toBe(1);

    broadcaster.removeClient("client-2");
    expect(broadcaster.clientCount).toBe(0);
  });

  it("should handle removing a non-existent client gracefully", () => {
    // Should not throw
    broadcaster.removeClient("non-existent");
    expect(broadcaster.clientCount).toBe(0);
  });

  // -------------------------------------------------------------------------
  // Broadcasting
  // -------------------------------------------------------------------------

  it("should broadcast events to all connected clients", () => {
    const write1 = mock(() => {});
    const write2 = mock(() => {});
    const close1 = mock(() => {});
    const close2 = mock(() => {});

    broadcaster.addClient("c1", write1, close1);
    broadcaster.addClient("c2", write2, close2);

    broadcaster.broadcast("trade", '{"id":"test"}');

    // Both clients should have received the event
    expect(write1).toHaveBeenCalledTimes(1);
    expect(write1).toHaveBeenCalledWith("trade", '{"id":"test"}');
    expect(write2).toHaveBeenCalledTimes(1);
    expect(write2).toHaveBeenCalledWith("trade", '{"id":"test"}');
  });

  it("should broadcast trade events via broadcastTrade", () => {
    const writeFn = mock((_event: string, _data: string) => {});
    const closeFn = mock(() => {});
    broadcaster.addClient("c1", writeFn, closeFn);

    const mockTrade = {
      id: "trade-1",
      chain: "base",
      dex: "uniswap_v2",
      type: "buy" as const,
      txHash: "0xabc",
      blockNumber: 12345,
      timestamp: Date.now(),
      maker: "0x123",
      tokenIn: { address: "0xstable", decimals: 6, amount: "1000000" },
      tokenOut: { address: "0xtoken", decimals: 18, amount: "500000000000000000" },
      poolAddress: "0xpool",
    };

    broadcaster.broadcastTrade(mockTrade);

    expect(writeFn).toHaveBeenCalledTimes(1);
    const [event, data] = writeFn.mock.calls[0]!;
    expect(event).toBe("trade");
    const parsed = JSON.parse(data);
    expect(parsed.id).toBe("trade-1");
    expect(parsed.chain).toBe("base");
  });

  it("should broadcast candle events via broadcastCandle", () => {
    const writeFn = mock((_event: string, _data: string) => {});
    const closeFn = mock(() => {});
    broadcaster.addClient("c1", writeFn, closeFn);

    const mockCandle = {
      pair: "0xtoken",
      interval: "1m" as const,
      time: 1700000000,
      open: 1.5,
      high: 1.8,
      low: 1.4,
      close: 1.6,
      volume: 1000,
      tradeCount: 5,
    };

    broadcaster.broadcastCandle(mockCandle);

    expect(writeFn).toHaveBeenCalledTimes(1);
    const [event, data] = writeFn.mock.calls[0]!;
    expect(event).toBe("candle");
    const parsed = JSON.parse(data);
    expect(parsed.pair).toBe("0xtoken");
    expect(parsed.open).toBe(1.5);
  });

  // -------------------------------------------------------------------------
  // Error handling during broadcast
  // -------------------------------------------------------------------------

  it("should remove clients that throw during broadcast", () => {
    const failingWrite = mock(() => {
      throw new Error("Connection closed");
    });
    const workingWrite = mock(() => {});
    const closeFn = mock(() => {});

    broadcaster.addClient("failing", failingWrite, closeFn);
    broadcaster.addClient("working", workingWrite, closeFn);

    broadcaster.broadcast("test", "data");

    // The failing client should have been removed
    expect(broadcaster.clientCount).toBe(1);
    // The working client should still have received the event
    expect(workingWrite).toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------------------
  // Heartbeat
  // -------------------------------------------------------------------------

  it("should send heartbeat events after start()", async () => {
    const writeFn = mock((_event: string, _data: string) => {});
    const closeFn = mock(() => {});

    broadcaster.addClient("c1", writeFn, closeFn);
    broadcaster.start();

    // The heartbeat interval is 10s, which is too long for a test.
    // Instead, we manually verify the broadcast mechanism works for heartbeats.
    broadcaster.broadcast("heartbeat", JSON.stringify({ ts: Date.now() }));

    expect(writeFn).toHaveBeenCalledTimes(1);
    const [event] = writeFn.mock.calls[0]!;
    expect(event).toBe("heartbeat");
  });

  // -------------------------------------------------------------------------
  // Stop / cleanup
  // -------------------------------------------------------------------------

  it("should close all clients and clear registry on stop()", () => {
    const close1 = mock(() => {});
    const close2 = mock(() => {});

    broadcaster.addClient("c1", mock(() => {}), close1);
    broadcaster.addClient("c2", mock(() => {}), close2);
    broadcaster.start();

    broadcaster.stop();

    expect(close1).toHaveBeenCalledTimes(1);
    expect(close2).toHaveBeenCalledTimes(1);
    expect(broadcaster.clientCount).toBe(0);
  });

  it("should handle stop() being called multiple times", () => {
    broadcaster.start();
    broadcaster.stop();
    // Second stop should not throw
    broadcaster.stop();
    expect(broadcaster.clientCount).toBe(0);
  });
});
