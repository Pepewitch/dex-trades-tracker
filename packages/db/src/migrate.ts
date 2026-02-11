import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import path from "node:path";

/**
 * Run database migrations. Execute with: bun run packages/db/src/migrate.ts
 */
async function main() {
  const connectionUrl = process.env.DATABASE_URL ?? "postgres://dev:dev@localhost:5432/trade_monitor";
  const client = postgres(connectionUrl, { max: 1 });
  const db = drizzle(client);

  // Resolve migrations folder relative to this file (works regardless of cwd)
  const migrationsFolder = path.resolve(import.meta.dir, "../drizzle");
  console.log("Running migrations from:", migrationsFolder);
  await migrate(db, { migrationsFolder });
  console.log("Migrations complete.");

  await client.end();
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
