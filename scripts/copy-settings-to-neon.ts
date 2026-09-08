/**
 * One-off: copy the `settings` table (Woo/Omnisend credentials + config) from
 * the local PGlite DB into hosted Neon, so the deployed app and `pnpm backfill`
 * can authenticate without putting secrets in env files.
 *
 * Reads PGlite directly (bypassing the DATABASE_URL-aware db module), so stop
 * `pnpm dev` first — PGlite is single-writer. Requires DATABASE_URL (Neon).
 *
 * Run with: pnpm exec tsx --env-file-if-exists=.env.local scripts/copy-settings-to-neon.ts
 */
import { PGlite } from "@electric-sql/pglite";
import { neon } from "@neondatabase/serverless";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("✗ DATABASE_URL (Neon) is not set in env.");
    process.exit(1);
  }

  const local = new PGlite("./.pgdata");
  await local.waitReady;
  const { rows } = await local.query<{ key: string; value: unknown }>(
    "SELECT key, value FROM settings",
  );
  console.log(`read ${rows.length} settings row(s) from local PGlite`);

  const sql = neon(url);
  for (const r of rows) {
    await sql.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [r.key, r.value === null ? null : JSON.stringify(r.value)],
    );
    console.log(`  → ${r.key}`);
  }

  await local.close();
  console.log("✓ settings copied to Neon");
}

main().catch((e) => {
  console.error("✗ copy failed:", e);
  process.exit(1);
});
