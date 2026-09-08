/**
 * Backfill order detail fields (shipping, payment method, coupon codes, refunds,
 * sales channel) into existing woo_orders rows — detail-only, no order rewrite.
 * Enables full order history (§4), complaints/refunds (§15) and net profit (§16).
 *
 * Run with: pnpm backfill:order-details   (targets Neon when DATABASE_URL is set)
 */
import { syncOrderDetails } from "@/lib/woo/sync";
import { isWooConfigured } from "@/lib/settings";
import { closeDb } from "@/db";

async function main() {
  if (!(await isWooConfigured())) {
    console.error("✗ WooCommerce is not configured (no read-only keys).");
    process.exit(1);
  }
  console.log("→ Backfilling order detail fields (shipping/payment/coupons/refunds)…");
  const r = await syncOrderDetails();
  console.log(`✓ done — ${r.updated} orders updated across ${r.pages} pages`);
  await closeDb();
}

main().catch((err) => {
  console.error("✗ backfill:order-details failed:", err);
  process.exit(1);
});
