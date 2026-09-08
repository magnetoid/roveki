/**
 * One-time full history backfill into HOSTED Postgres (Neon), run from your
 * machine where there's no serverless time limit. A 100k-order pull can take
 * 30+ minutes — far beyond any Vercel function's budget — so it lives here.
 *
 * Prerequisites in .env.local:
 *   DATABASE_URL   = your Neon connection string (postgresql://…)
 *   WOO_STORE_URL / WOO_CONSUMER_KEY / WOO_CONSUMER_SECRET  (read-only Woo keys)
 *
 * After this completes, Vercel Cron (/api/cron) keeps the cloud DB fresh with
 * fast incremental syncs. Does NOT push to Omnisend — do that from the UI/cron.
 *
 * Run with: pnpm backfill
 */
import { runSync, syncContacts } from "@/lib/woo/sync";
import { runRecompute } from "@/lib/analytics/recompute";
import { installTemplates, materializeAll } from "@/lib/segments/service";
import { isHostedDb, closeDb } from "@/db";

async function main() {
  if (!isHostedDb) {
    console.error(
      "✗ DATABASE_URL is not set. Put your Neon connection string in .env.local first.\n" +
        "  (Without it, this would write to the local PGlite DB, not the cloud.)",
    );
    process.exit(1);
  }

  console.log("→ Full backfill into hosted Postgres (Neon). This can take a while…");
  const sync = await runSync({ type: "full", trigger: "manual" });
  console.log(`  sync: ${sync.status}`);
  if (sync.status !== "success") {
    console.error("✗ sync did not finish cleanly — see errors above. Re-run to resume.");
    process.exit(1);
  }

  console.log("→ Syncing contacts (billing → customer_contact)…");
  const contacts = await syncContacts();
  console.log(`  contacts: ${contacts.contacts}`);

  console.log("→ Recomputing analytics…");
  await runRecompute({ trigger: "manual" });

  console.log("→ Installing segment templates + materializing members…");
  await installTemplates(5);
  const seg = await materializeAll();
  console.log(`  segments: ${seg.segments}, members: ${seg.members}`);

  console.log("✓ backfill complete — deploy to Vercel and let Cron keep it fresh.");
  await closeDb();
}

main().catch((err) => {
  console.error("✗ backfill failed:", err);
  process.exit(1);
});
