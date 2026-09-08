/**
 * Pre-warm the shared PGlite test fixture cache ONCE before the suite runs
 * (wired as the `pretest` script). `node --test` starts ~one process per test
 * file concurrently; if the migration-dump cache is cold they would all migrate
 * at once — a CPU stampede plus a write race on the cache file. Warming it here,
 * serially, means every test process instead loads the ready .tar (~150ms).
 * When the cache is already warm this is a no-op load and returns immediately.
 */
import { installTestDb, teardownTestDb } from "./db";

installTestDb()
  .then(teardownTestDb)
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[warm-cache] failed:", err);
    process.exit(1);
  });
