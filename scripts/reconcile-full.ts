/**
 * Full order reconcile — the sweep that catches an order trashed in WooCommerce
 * MORE than 90 days after it was created, which the windowed daily pass can
 * never see. Until it runs, that order's revenue stays in spend, RFM and
 * cohorts permanently.
 *
 * It lists every order id in the store, one page per round trip. At 100 ids a
 * page that is ~1,100 requests on a 110k-order store — several minutes, which
 * does not fit in a serverless function the platform kills at 300 seconds. The
 * cron therefore skips it and logs why (see `fullReconcileFits`); this is where
 * it belongs instead. Nothing here has a time limit.
 *
 * GET-only, like every other Woo path (ADR 0007). It marks orders that are gone
 * from the store as `deleted_remote` locally and revives any that reappear; it
 * never writes to WooCommerce.
 *
 * Run with: pnpm reconcile:full   (targets Neon when DATABASE_URL is set)
 */
import { reconcileDeletedOrdersFull } from "@/lib/woo/sync";
import { isWooConfigured } from "@/lib/settings";
import { getDb, closeDb } from "@/db";

async function main() {
  if (!(await isWooConfigured())) {
    console.error("✗ WooCommerce is not configured (no read-only keys).");
    process.exit(1);
  }
  const db = await getDb();
  console.log("→ Listing every order id in the store (this takes a few minutes)…");
  // No budget: that is the entire reason this script exists.
  const r = await reconcileDeletedOrdersFull(db, { budgetMs: Number.POSITIVE_INFINITY });
  if (r.aborted) {
    console.error("✗ aborted before completing — nothing was marked.");
    process.exit(1);
  }
  console.log(
    `✓ done — ${r.pages} page(s) listed, ${r.marked} order(s) marked deleted_remote, ${r.revived} revived`,
  );
  if (r.marked > 0) {
    console.log("→ Those orders no longer count toward revenue. Run a recompute so spend/RFM/cohorts catch up.");
  }
  await closeDb();
}

main().catch((err) => {
  console.error("✗ reconcile:full failed:", err);
  process.exit(1);
});
