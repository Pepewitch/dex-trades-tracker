/**
 * Server Entrypoint — Hono HTTP server for the real-time DEX trade monitor
 *
 * This is the main entry point for the backend server. It:
 * 1. Creates the Hono app with CORS middleware for the Next.js frontend.
 * 2. Initializes shared services: SSEBroadcaster, RedisManager, CandleBuilder.
 * 3. Mounts route handlers for SSE streaming, REST trades, and candle data.
 * 4. Subscribes to Redis trade channels and wires up the processing pipeline:
 *    Trade → CandleBuilder → SSE broadcast
 * 5. Exposes a /health endpoint for monitoring.
 *
 * The server is designed to run under Bun's built-in HTTP server via the
 * default export pattern: `export default { port, fetch: app.fetch }`.
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { SSEBroadcaster } from "./sse.js";
import { RedisManager } from "./redis.js";
import { CandleBuilder } from "./candle-builder.js";
import { createTradesRouter } from "./routes/trades.js";
import { createCandlesRouter } from "./routes/candles.js";
import { rateLimiter } from "./middleware/rate-limiter.js";

// ---------------------------------------------------------------------------
// Initialize shared services
// ---------------------------------------------------------------------------

/** SSE broadcaster manages all connected SSE clients */
const broadcaster = new SSEBroadcaster();
broadcaster.start();

/** Redis manager for Pub/Sub and cache reads */
const redis = new RedisManager();

/** Candle builder aggregates trades into OHLCV candles in memory */
const candleBuilder = new CandleBuilder();

// ---------------------------------------------------------------------------
// Create Hono app
// ---------------------------------------------------------------------------

const app = new Hono();

// Rate limiting middleware (120 req/min per IP)
app.use("/*", rateLimiter());

// CORS middleware allows the Next.js frontend to call our API
app.use(
  "/*",
  cors({
    origin: ["http://localhost:3000", "http://localhost:3001"],
  }),
);

// ---------------------------------------------------------------------------
// Mount routes
// ---------------------------------------------------------------------------

// SSE stream + REST trades endpoint (uses broadcaster and Redis)
const tradesRouter = createTradesRouter(broadcaster, redis);
app.route("/", tradesRouter);

// Candle data endpoint (uses Postgres — pass null for now; DB will be
// connected when DATABASE_URL is available)
let db: import("@trade-monitor/db").Database | null = null;
try {
  if (process.env.DATABASE_URL) {
    const { createDb } = await import("@trade-monitor/db");
    db = createDb();
  }
} catch {
  console.warn("Database not available — candle endpoint will return 503");
}

const candlesRouter = createCandlesRouter(db);
app.route("/", candlesRouter);

// ---------------------------------------------------------------------------
// Health check endpoint
// ---------------------------------------------------------------------------

/**
 * GET /health — Health check endpoint
 *
 * Returns basic server status including the number of connected SSE clients.
 * Used by load balancers, monitoring systems, and the frontend.
 */
app.get("/health", (c) => {
  return c.json({
    status: "ok",
    uptime: process.uptime(),
    clients: broadcaster.clientCount,
    redisHealthy: redis.isHealthy,
  });
});

// ---------------------------------------------------------------------------
// Wire up Redis → CandleBuilder → SSE pipeline
// ---------------------------------------------------------------------------

/**
 * Subscribe to Redis trade channels. When a trade arrives:
 * 1. Broadcast it to all SSE clients immediately
 * 2. Feed it to the candle builder; if a candle is updated, broadcast that too
 */
redis.subscribeTrades((trade) => {
  // Step 1: Broadcast the raw trade to all connected SSE clients
  broadcaster.broadcastTrade(trade);

  // Step 2: Update candle data and broadcast if there's an update
  const candle = candleBuilder.processTrade(trade);
  if (candle) {
    broadcaster.broadcastCandle(candle);
  }
}).catch((err) => {
  // Redis subscription failure is non-fatal in development (Redis may not be running).
  // In production, this would be a critical error.
  console.warn("Redis subscription failed (is Redis running?):", err.message);
});

// ---------------------------------------------------------------------------
// Periodic candle flush to Postgres
// ---------------------------------------------------------------------------

const FLUSH_INTERVAL_MS = 10_000; // 10 seconds

let flushInterval: ReturnType<typeof setInterval> | null = null;

if (db) {
  flushInterval = setInterval(async () => {
    try {
      await candleBuilder.flushToDb(db);
    } catch (err: any) {
      console.error("Candle flush failed:", err.message);
    }
  }, FLUSH_INTERVAL_MS);
  console.log("Candle flush to Postgres enabled (every 10s)");
}

// Graceful shutdown: flush candles, stop broadcaster, disconnect Redis
async function shutdown() {
  if (flushInterval) clearInterval(flushInterval);
  if (db) {
    try {
      await candleBuilder.flushToDb(db);
    } catch (err: any) {
      console.error("Final candle flush failed:", err.message);
    }
  }
  broadcaster.stop();
  await redis.disconnect();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// ---------------------------------------------------------------------------
// Start server
// ---------------------------------------------------------------------------

const port = Number(process.env.PORT ?? 3001);
console.log(`Server starting on port ${port}`);

export default { port, fetch: app.fetch };

// Also export individual components for testing
export { app, broadcaster, redis, candleBuilder };
