/**
 * Apply Drizzle migrations against whichever database is configured.
 *
 * The driver is chosen the same way the app chooses it (`dbDriver()`), so
 * migrations can never run through a different client than the one serving
 * requests — the failure mode that leaves a schema half-applied because the
 * migrator reached one database and the app another.
 *
 * Run with: pnpm db:migrate
 *
 * On a container host this runs at boot, before the server accepts traffic.
 * It is safe to run repeatedly: Drizzle records applied migrations and skips
 * them, so a redeploy of an unchanged schema is a no-op.
 */
import { getDb, closeDb, dbDriver } from "./index";

async function main() {
  const db = await getDb();
  const driver = dbDriver();

  if (driver === "neon") {
    const { migrate } = await import("drizzle-orm/neon-http/migrator");
    await migrate(db as never, { migrationsFolder: "./drizzle" });
    console.log("✓ migrations applied (Neon)");
  } else if (driver === "pg") {
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(db as never, { migrationsFolder: "./drizzle" });
    console.log("✓ migrations applied (Postgres)");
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
