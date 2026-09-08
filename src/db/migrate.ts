/**
 * Apply Drizzle migrations. Uses Neon when DATABASE_URL is set, else local PGlite.
 * Run with: pnpm db:migrate
 */
import { getDb, closeDb } from "./index";

async function main() {
  const db = await getDb();
  if (process.env.DATABASE_URL) {
    const { migrate } = await import("drizzle-orm/neon-http/migrator");
    await migrate(db as never, { migrationsFolder: "./drizzle" });
    console.log("✓ migrations applied (Neon)");
  } else {
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: "./drizzle" });
    console.log("✓ migrations applied (PGlite)");
  }
  await closeDb();
}

main().catch((err) => {
  console.error("✗ migration failed:", err);
  process.exit(1);
});
