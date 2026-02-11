/**
 * SSE Broadcast Manager
 *
 * Manages Server-Sent Event connections for real-time trade streaming.
 * The broadcaster maintains a registry of connected SSE clients and provides
 * methods to broadcast trade and candle events to all of them simultaneously.
 *
 * Architecture:
 * - Each connected client is identified by a unique string ID.
 * - Clients register a `write` callback (to push SSE frames) and a `close`
 *   callback (to terminate the connection gracefully).
 * - A periodic heartbeat (every 10 seconds) keeps connections alive through
 *   proxies and load balancers that may drop idle connections.
 * - If writing to a client throws, the client is assumed disconnected and
 *   automatically removed from the registry.
 *
 * Usage:
 *   const broadcaster = new SSEBroadcaster();
 *   broadcaster.start();
 *   // ... on new SSE connection:
 *   broadcaster.addClient(id, writeFn, closeFn);
 *   // ... when a new trade arrives from Redis:
 *   broadcaster.broadcastTrade(trade);
 */

import type { UnifiedTrade, OHLCVCandle } from "@trade-monitor/shared";

/** Maximum number of concurrent SSE client connections */
const MAX_CLIENTS = 1000;

/** Max connection lifetime in milliseconds (24 hours) */
const MAX_CLIENT_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Represents a single connected SSE client with its write and close callbacks.
 */
interface SSEClient {
  /** Push an SSE event frame to this client's stream */
  write: (event: string, data: string) => void;
  /** Gracefully close the SSE stream for this client */
  close: () => void;
  /** When this client connected */
  connectedAt: number;
}

export class SSEBroadcaster {
  /** Map of client ID to their SSE write/close handles */
  private clients = new Map<string, SSEClient>();

  /** Reference to the heartbeat interval timer so we can clear it on stop */
  private heartbeatInterval: Timer | null = null;

  /**
   * Start the broadcaster. Begins sending heartbeat events every 10 seconds
   * to keep SSE connections alive through proxies and firewalls.
   */
  start() {
    this.heartbeatInterval = setInterval(() => {
      // Sweep: remove clients that have been connected too long
      const now = Date.now();
      for (const [id, client] of this.clients) {
        if (now - client.connectedAt > MAX_CLIENT_AGE_MS) {
          try { client.close(); } catch { /* already disconnected */ }
          this.clients.delete(id);
        }
      }
      this.broadcast("heartbeat", JSON.stringify({ ts: now }));
    }, 10_000);
  }

  /**
   * Stop the broadcaster. Clears the heartbeat interval and closes all
   * connected clients, then empties the client registry.
   */
  stop() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    for (const [, client] of this.clients) {
      try {
        client.close();
      } catch {
        // Client may already be disconnected; ignore errors during cleanup
      }
    }
    this.clients.clear();
  }

  /**
   * Returns the number of currently connected SSE clients.
   * Useful for monitoring and health checks.
   */
  get clientCount(): number {
    return this.clients.size;
  }

  /**
   * Register a new SSE client connection.
   *
   * @param id - Unique identifier for this client (typically a UUID)
   * @param write - Callback to push an SSE event frame (event name + data payload)
   * @param close - Callback to close the SSE stream
   */
  /**
   * Register a new SSE client connection.
   * Throws if the server is at maximum client capacity.
   */
  addClient(
    id: string,
    write: (event: string, data: string) => void,
    close: () => void,
  ) {
    if (this.clients.size >= MAX_CLIENTS) {
      throw new Error("SSE server at maximum capacity");
    }
    this.clients.set(id, { write, close, connectedAt: Date.now() });
  }

  /**
   * Remove a client from the registry. Called when a client disconnects
   * or when an error is detected during broadcast.
   *
   * @param id - The client ID to remove
   */
  removeClient(id: string) {
    this.clients.delete(id);
  }

  /**
   * Broadcast a named event with a data payload to ALL connected clients.
   * If writing to a specific client throws an error, that client is assumed
   * to be disconnected and is automatically removed.
   *
   * @param event - SSE event name (e.g. "trade", "candle", "heartbeat")
   * @param data - Serialized JSON payload string
   */
  broadcast(event: string, data: string) {
    for (const [id, client] of this.clients) {
      try {
        client.write(event, data);
      } catch {
        // Writing failed — client is likely disconnected. Remove it.
        this.clients.delete(id);
      }
    }
  }

  /**
   * Convenience method to broadcast a new trade event to all clients.
   * Serializes the UnifiedTrade to JSON and sends it under the "trade" event.
   *
   * @param trade - The unified trade object to broadcast
   */
  broadcastTrade(trade: UnifiedTrade) {
    this.broadcast("trade", JSON.stringify(trade));
  }

  /**
   * Convenience method to broadcast an updated candle to all clients.
   * Serializes the OHLCVCandle to JSON and sends it under the "candle" event.
   *
   * @param candle - The OHLCV candle to broadcast
   */
  broadcastCandle(candle: OHLCVCandle) {
    this.broadcast("candle", JSON.stringify(candle));
  }
}
