/**
 * Integration Tests — End-to-end testing without external dependencies
 *
 * These tests verify the full request/response cycle of the Hono server:
 * 1. SSE endpoint (/sse) — connect, receive events, verify format
 * 2. Health endpoint (/health) — verify response shape
 * 3. Trades REST endpoint (/api/trades) — with mocked Redis
 * 4. Full pipeline — broadcaster emits trade → SSE client receives it
 *
 * We create a fresh Hono app for each test to avoid state leakage.
 * External dependencies (Redis, Postgres) are mocked or bypassed.
 */

import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { SSEBroadcaster } from "../src/sse";
import { createTradesRouter } from "../src/routes/trades";
import type { UnifiedTrade } from "@trade-monitor/shared";

// ---------------------------------------------------------------------------
// Mock Redis manager that returns canned data
// ---------------------------------------------------------------------------

/**
 * A minimal mock of RedisManager that returns pre-configured trades
 * without requiring a live Redis connection.
 */
function createMockRedis(mockTrades: UnifiedTrade[] = []) {
  return {
    subscribeTrades: async () => {},
    getRecentTrades: async (_chain?: string, _limit?: number) => mockTrades,
    disconnect: async () => {},
  };
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe("Integration Tests", () => {
  let broadcaster: SSEBroadcaster;
  let app: Hono;

  beforeEach(() => {
    broadcaster = new SSEBroadcaster();
    // Don't start heartbeat in tests — it would interfere with assertions
  });

  afterEach(() => {
    broadcaster.stop();
  });

  /**
   * Build a test Hono app with the given mock Redis.
   * Includes CORS, trades routes, and health check.
   */
  function buildApp(mockRedis = createMockRedis()) {
    const testApp = new Hono();

    testApp.use(
      "/*",
      cors({
        origin: ["http://localhost:3000", "http://localhost:3001"],
      }),
    );

    const tradesRouter = createTradesRouter(
      broadcaster,
      mockRedis as any,
    );
    testApp.route("/", tradesRouter);

    testApp.get("/health", (c) => {
      return c.json({
        status: "ok",
        uptime: process.uptime(),
        clients: broadcaster.clientCount,
      });
    });

    app = testApp;
    return testApp;
  }

  // -------------------------------------------------------------------------
  // Health check
  // -------------------------------------------------------------------------

  describe("GET /health", () => {
    it("should return status ok with client count", async () => {
      const testApp = buildApp();
      const res = await testApp.request("/health");

      expect(res.status).toBe(200);
      const body = (await res.json()) as { status: string; uptime: number; clients: number };
      expect(body.status).toBe("ok");
      expect(typeof body.uptime).toBe("number");
      expect(body.clients).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // REST trades endpoint
  // -------------------------------------------------------------------------

  describe("GET /api/trades", () => {
    it("should return an empty array when no trades exist", async () => {
      const testApp = buildApp(createMockRedis([]));
      const res = await testApp.request("/api/trades");

      expect(res.status).toBe(200);
      const body = (await res.json()) as unknown[];
      expect(Array.isArray(body)).toBe(true);
      expect(body).toHaveLength(0);
    });

    it("should return mock trades from Redis", async () => {
      const mockTrades: UnifiedTrade[] = [
        {
          id: "t1",
          chain: "base",
          dex: "uniswap_v2",
          type: "buy",
          txHash: "0x1",
          blockNumber: 100,
          timestamp: 1700000001000,
          maker: "0xmaker",
          tokenIn: { address: "0xstable", decimals: 6, amount: "1000000" },
          tokenOut: { address: "0xtoken", decimals: 18, amount: "1000000000000000000" },
          poolAddress: "0xpool",
        },
      ];

      const testApp = buildApp(createMockRedis(mockTrades));
      const res = await testApp.request("/api/trades");

      expect(res.status).toBe(200);
      const body = (await res.json()) as { id: string }[];
      expect(body).toHaveLength(1);
      expect(body[0].id).toBe("t1");
    });

    it("should pass chain query parameter", async () => {
      let capturedChain: string | undefined;

      const mockRedis = {
        subscribeTrades: async () => {},
        getRecentTrades: async (chain?: string, _limit?: number) => {
          capturedChain = chain;
          return [];
        },
        disconnect: async () => {},
      };

      const testApp = buildApp(mockRedis as any);
      await testApp.request("/api/trades?chain=solana");

      expect(capturedChain).toBe("solana");
    });
  });

  // -------------------------------------------------------------------------
  // SSE endpoint
  // -------------------------------------------------------------------------

  describe("GET /sse", () => {
    it("should return a streaming response with correct content type", async () => {
      const testApp = buildApp();
      const res = await testApp.request("/sse");

      // SSE responses have content-type: text/event-stream
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      expect(res.status).toBe(200);

      // Read the first chunk of the stream — should contain the "connected" event
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();

      const { value, done } = await reader.read();
      expect(done).toBe(false);

      const text = decoder.decode(value);
      // SSE format: "event: connected\ndata: {...}\nid: ...\n\n"
      expect(text).toContain("event: connected");
      expect(text).toContain("clientId");

      // Clean up — cancel the stream reader
      await reader.cancel();
    });

    it("should register the client with the broadcaster", async () => {
      const testApp = buildApp();

      expect(broadcaster.clientCount).toBe(0);

      const res = await testApp.request("/sse");

      // Read the initial connected event to ensure registration completes
      const reader = res.body!.getReader();
      await reader.read();

      // After connection, the broadcaster should have one client
      expect(broadcaster.clientCount).toBe(1);

      // Clean up
      await reader.cancel();
    });
  });

  // -------------------------------------------------------------------------
  // Full pipeline: broadcast trade → SSE client receives it
  // -------------------------------------------------------------------------

  describe("SSE trade broadcasting", () => {
    it("should deliver broadcasted trades to connected SSE clients", async () => {
      const testApp = buildApp();

      // Connect an SSE client
      const res = await testApp.request("/sse");
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();

      // Read the initial "connected" event
      const { value: initialValue } = await reader.read();
      const initialText = decoder.decode(initialValue);
      expect(initialText).toContain("event: connected");

      // Now broadcast a trade through the broadcaster
      const mockTrade: UnifiedTrade = {
        id: "sse-trade-1",
        chain: "base",
        dex: "uniswap_v2",
        type: "buy",
        txHash: "0xsse1",
        blockNumber: 12345,
        timestamp: Date.now(),
        maker: "0xmaker",
        tokenIn: { address: "0xstable", decimals: 6, amount: "1000000" },
        tokenOut: { address: "0xtoken", decimals: 18, amount: "1000000000000000000" },
        poolAddress: "0xpool",
      };

      broadcaster.broadcastTrade(mockTrade);

      // Read the next chunk — should contain the trade event
      const { value: tradeValue } = await reader.read();
      const tradeText = decoder.decode(tradeValue);

      expect(tradeText).toContain("event: trade");
      expect(tradeText).toContain("sse-trade-1");

      // Clean up
      await reader.cancel();
    });

    it("should deliver broadcasted candles to connected SSE clients", async () => {
      const testApp = buildApp();

      // Connect an SSE client
      const res = await testApp.request("/sse");
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();

      // Read the initial "connected" event
      await reader.read();

      // Broadcast a candle
      broadcaster.broadcastCandle({
        pair: "0xtoken",
        interval: "1m",
        time: 1700000000,
        open: 1.5,
        high: 2.0,
        low: 1.0,
        close: 1.8,
        volume: 5000,
        tradeCount: 10,
      });

      // Read the next chunk
      const { value } = await reader.read();
      const text = decoder.decode(value);

      expect(text).toContain("event: candle");
      expect(text).toContain("0xtoken");

      // Clean up
      await reader.cancel();
    });
  });

  // -------------------------------------------------------------------------
  // CORS
  // -------------------------------------------------------------------------

  describe("CORS", () => {
    it("should include CORS headers for allowed origins", async () => {
      const testApp = buildApp();
      const res = await testApp.request("/health", {
        headers: { Origin: "http://localhost:3000" },
      });

      expect(res.headers.get("access-control-allow-origin")).toBe(
        "http://localhost:3000",
      );
    });
  });
});
