import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.js";

/**
 * Create a database client connected to the configured PostgreSQL instance.
 * Uses postgres.js driver which works well with both Node.js and Bun.
 *
 * @param url - PostgreSQL connection URL. Defaults to DATABASE_URL env var.
 * @returns Drizzle ORM database client with schema type inference
 */
export function createDb(url?: string) {
  const connectionUrl = url ?? process.env.DATABASE_URL ?? "postgres://dev:dev@localhost:5432/trade_monitor";
  const client = postgres(connectionUrl);
  return drizzle(client, { schema });
}

export type Database = ReturnType<typeof createDb>;

// Re-export schema for convenience
export * from "./schema/index.js";
