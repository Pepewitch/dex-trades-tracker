/**
 * IP-based sliding window rate limiter middleware for Hono.
 *
 * Uses a simple in-memory Map with periodic cleanup of expired entries.
 * Suitable for a single-server deployment.
 */

import type { MiddlewareHandler } from "hono";

/** Maximum requests per window per IP */
const MAX_REQUESTS = 120;

/** Window duration in milliseconds (1 minute) */
const WINDOW_MS = 60_000;

/** How often to clean up expired entries (5 minutes) */
const CLEANUP_INTERVAL_MS = 5 * 60_000;

interface RateLimitEntry {
  /** Timestamps of requests within the current window */
  timestamps: number[];
}

/**
 * Create a rate limiter middleware.
 *
 * @returns Hono middleware that enforces IP-based rate limits
 */
export function rateLimiter(): MiddlewareHandler {
  const store = new Map<string, RateLimitEntry>();

  // Periodic cleanup of expired entries
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of store) {
      entry.timestamps = entry.timestamps.filter((ts) => now - ts < WINDOW_MS);
      if (entry.timestamps.length === 0) {
        store.delete(ip);
      }
    }
  }, CLEANUP_INTERVAL_MS);

  // Don't block process exit
  if (cleanupInterval.unref) {
    cleanupInterval.unref();
  }

  return async (c, next) => {
    // Extract client IP from various headers or connection info
    const ip =
      c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
      c.req.header("x-real-ip") ??
      "unknown";

    const now = Date.now();
    let entry = store.get(ip);

    if (!entry) {
      entry = { timestamps: [] };
      store.set(ip, entry);
    }

    // Remove timestamps outside the window
    entry.timestamps = entry.timestamps.filter((ts) => now - ts < WINDOW_MS);

    if (entry.timestamps.length >= MAX_REQUESTS) {
      return c.json(
        { error: "Too many requests. Please try again later." },
        429,
      );
    }

    entry.timestamps.push(now);
    await next();
  };
}
