/**
 * Local database snapshot — the "backup before deploy" safety net (AGENTS.md).
 * Reuses the drift-proof backup engine (buildArchive) to write a gzipped archive
 * to the gitignored backups/local/, so a broken production deploy can be reverted
 * quickly with `pnpm db:restore:local <file>`. Reads whatever DB the app is
 * configured for (Neon via .env.local, or local PGlite).
 *
 *   pnpm db:backup:local
 */
import { gzipSync } from "node:zlib";
import { brandFileSlug } from "@/lib/settings";
import { writeFileSync, mkdirSync } from "node:fs";
import { buildArchive, fileStamp } from "@/lib/backup/core";
import { closeDb } from "@/db";

async function main() {
  console.log("Snapshotting the database locally (reading the live DB)…");
  const { archive, manifest, tableErrors } = await buildArchive("full");
  const rows = Object.values(manifest).reduce((a, b) => a + b, 0);
  const gz = gzipSync(Buffer.from(JSON.stringify(archive)));
  mkdirSync("backups/local", { recursive: true });
  const name = `${await brandFileSlug()}-database-full-${fileStamp(archive.createdAt)}${archive.partial ? "-partial" : ""}.json.gz`;
  const path = `backups/local/${name}`;
  writeFileSync(path, gz);

  console.log(`\n✅ Local DB backup: ${path}`);
  console.log(
    `   ${rows.toLocaleString()} rows · ${Object.keys(manifest).length} tables · ${(gz.length / 1024 / 1024).toFixed(1)} MB gzipped`,
  );
  const failed = Object.keys(tableErrors);
  if (failed.length) console.log(`   ⚠ ${failed.length} table(s) failed to dump: ${failed.join(", ")}`);
  console.log(`\n   Revert with:  pnpm db:restore:local ${path}`);
  await closeDb();
}

main().catch((e) => {
  console.error("\n✗ Local backup FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
