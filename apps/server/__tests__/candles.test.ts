/**
 * Candles Route Tests
 *
 * Verifies the candles REST endpoint correctly:
 * - Rejects invalid intervals with 400
 * - Returns 503 when the database is unavailable
 * - Accepts all valid intervals
 * - Validates `from` and `to` query parameters
 * - Rejects `from` > `to` with 400
 * - Returns 200 for valid time range queries
 */

import { describe, it, expect } from "bun:test";
import { createCandlesRouter } from "../src/routes/candles";

/**
 * Creates a mock database object that mimics Drizzle ORM's chainable query API.
 *
 * Drizzle queries are thenable (awaitable), so the mock implements `.then()`
 * on the chain to resolve with the provided rows array. Every chainable method
 * (select, from, where, orderBy, limit) returns the same chain object so
 * calls can be composed in any order.
 */
function createMockDb(rows: any[] = []) {
  const chain: any = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    then: (resolve: any) => resolve(rows),
  };
  return chain;
}

describe("Candles Route", () => {
  // ---------------------------------------------------------------------------
  // Interval validation
  // ---------------------------------------------------------------------------

  it("should return 400 for an invalid interval", async () => {
    const app = createCandlesRouter(null);
    const res = await app.request("/api/candles/0xtoken/2m");

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("Invalid interval");
  });

  it("should accept all valid intervals", async () => {
    const validIntervals = ["1m", "5m", "15m", "1h", "4h", "1d"];

    for (const interval of validIntervals) {
      const db = createMockDb();
      const app = createCandlesRouter(db);
      const res = await app.request(`/api/candles/0xtoken/${interval}`);

      expect(res.status).toBe(200);
    }
  });

  // ---------------------------------------------------------------------------
  // Database availability
  // ---------------------------------------------------------------------------

  it("should return 503 when the database is null", async () => {
    const app = createCandlesRouter(null);
    const res = await app.request("/api/candles/0xtoken/1m");

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("Database not available");
  });

  // ---------------------------------------------------------------------------
  // Query parameter validation — from
  // ---------------------------------------------------------------------------

  it("should return 400 for a non-numeric 'from' parameter", async () => {
    const app = createCandlesRouter(createMockDb());
    const res = await app.request("/api/candles/0xtoken/1m?from=abc");

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("from");
  });

  it("should return 400 for a negative 'from' parameter", async () => {
    const app = createCandlesRouter(createMockDb());
    const res = await app.request("/api/candles/0xtoken/1m?from=-1");

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("from");
  });

  // ---------------------------------------------------------------------------
  // Query parameter validation — from > to
  // ---------------------------------------------------------------------------

  it("should return 400 when 'from' is greater than 'to'", async () => {
    const app = createCandlesRouter(createMockDb());
    const res = await app.request("/api/candles/0xtoken/1m?from=200&to=100");

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("from");
  });

  // ---------------------------------------------------------------------------
  // Valid time range
  // ---------------------------------------------------------------------------

  it("should return 200 for a valid time range", async () => {
    const db = createMockDb();
    const app = createCandlesRouter(db);
    const res = await app.request("/api/candles/0xtoken/1m?from=100&to=200");

    expect(res.status).toBe(200);
    const body = (await res.json()) as any[];
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBe(0);
  });
});
