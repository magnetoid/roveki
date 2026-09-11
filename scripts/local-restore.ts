/**
 * Restore a local database snapshot taken by `pnpm db:backup:local` — the quick
 * revert after a broken deploy. Upserts every archived row by primary key (heals
 * changed/deleted rows); it does NOT remove rows created after the snapshot or
 * revert schema/migrations. Reads whatever DB the app is configured for.
 *
 *   pnpm db:restore:local backups/local/roveki-database-full-YYYY-MM-DD_HH-MM-SS.json.gz
 */
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { applyArchive, type Archive } from "@/lib/backup/core";
import { closeDb } from "@/db";

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: pnpm db:restore:local <path-to-backup.json.gz>");
    process.exit(1);
  }
  console.log(`Restoring ${file} onto the live DB (upsert by primary key)…`);
  const archive = JSON.parse(gunzipSync(readFileSync(file)).toString("utf-8")) as Archive;
  const totals = await applyArchive(archive);
  const rows = Object.values(totals).reduce((a, b) => a + b, 0);

  console.log(`\n✅ Restored ${rows.toLocaleString()} rows across ${Object.keys(totals).length} tables.`);
  console.log(
    "   Note: upsert only — it heals changed/deleted rows but does not remove rows created after the\n" +
      "   snapshot or revert schema/migrations. For a full point-in-time revert use Neon branching/PITR.",
  );
  await closeDb();
}

main().catch((e) => {
  console.error("\n✗ Restore FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
