/**
 * Trades Route — SSE streaming and REST endpoint for recent trades
 *
 * This module defines two endpoints:
 *
 * 1. GET /sse — Server-Sent Events stream
 *    - Clients connect and receive real-time trade and candle events.
 *    - Uses Hono's streamSSE helper to manage the HTTP response stream.
 *    - Sends a "connected" event on initial connection with the client ID.
 *    - Events: "trade" (new trade), "candle" (candle update), "heartbeat" (keep-alive)
 *
 * 2. GET /api/trades — REST endpoint for recent trades
 *    - Query params: chain (optional, "base"|"solana"), limit (optional, default 50)
 *    - Returns JSON array of recent trades from Redis sorted sets.
 *    - Used by the frontend for initial page load before SSE takes over.
 *
 * Both endpoints are mounted on the main Hono app in index.ts.
 * Dependencies (SSEBroadcaster, RedisManager) are injected via factory function
 * to enable testing with mocks.
 */

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { SSEBroadcaster } from "../sse.js";
import type { RedisManager } from "../redis.js";

/**
 * Create the trades router with injected dependencies.
 *
 * Using dependency injection allows us to:
 * - Test routes with mock broadcaster and Redis
 * - Share a single broadcaster/Redis instance across the app
 *
 * @param broadcaster - The SSE broadcaster instance for managing client connections
 * @param redis - The Redis manager instance for reading cached trades
 * @returns Hono app instance with /sse and /api/trades routes
 */
export function createTradesRouter(
  broadcaster: SSEBroadcaster,
  redis: RedisManager,
): Hono {
  const app = new Hono();

  /**
   * GET /sse — Server-Sent Events stream
   *
   * Establishes a long-lived HTTP connection that pushes real-time events.
   * The client receives:
   * - "connected" event immediately with their assigned client ID
   * - "trade" events as new trades arrive from Redis Pub/Sub
   * - "candle" events as candle data is updated
   * - "heartbeat" events every 10s to keep the connection alive
   */
  app.get("/sse", (c) => {
    return streamSSE(c, async (stream) => {
      // Generate a unique client ID for this connection
      const clientId = crypto.randomUUID();

      // Register this client with the broadcaster so it receives events.
      try {
        broadcaster.addClient(
          clientId,
          (event: string, data: string) => {
            stream.writeSSE({ event, data, id: clientId });
          },
          () => {
            stream.abort();
          },
        );
      } catch {
        // Server at capacity — close the stream
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify({ error: "Server at capacity" }),
          id: clientId,
        });
        stream.abort();
        return;
      }

      // Send an initial "connected" event so the client knows it's live
      await stream.writeSSE({
        event: "connected",
        data: JSON.stringify({ clientId }),
        id: clientId,
      });

      // Keep the stream open until the client disconnects.
      // The onAbort callback fires when the client closes the connection.
      stream.onAbort(() => {
        broadcaster.removeClient(clientId);
      });

      // Block the handler to keep the stream alive.
      // This promise resolves when the stream is aborted (client disconnects).
      await new Promise<void>((resolve) => {
        stream.onAbort(() => resolve());
      });
    });
  });

  /**
   * GET /api/trades — Recent trades REST endpoint
   *
   * Returns the most recent trades from Redis sorted sets as JSON.
   * Used by the frontend for initial data loading.
   *
   * Query parameters:
   * - chain (optional): Filter by chain — "base" or "solana"
   * - limit (optional): Number of trades to return (default 50, max 200)
   */
  app.get("/api/trades", async (c) => {
    const chain = c.req.query("chain");
    const limitStr = c.req.query("limit");
    const limit = Math.max(1, Math.min(Number(limitStr) || 50, 200));

    try {
      const trades = await redis.getRecentTrades(
        chain || undefined,
        limit,
      );
      return c.json(trades);
    } catch (error) {
      console.error("Failed to fetch recent trades:", error);
      return c.json({ error: "Failed to fetch trades" }, 500);
    }
  });

  return app;
}
