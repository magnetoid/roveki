/**
 * Recover contact details (phone, clinic=company, address) from WooCommerce
 * order billing into customer_contact. Billing-only re-pull — no full order
 * rewrite — so it's much lighter than `pnpm backfill`.
 *
 * Run with: pnpm backfill:contacts   (targets Neon when DATABASE_URL is set)
 */
import { syncContacts } from "@/lib/woo/sync";
import { isWooConfigured } from "@/lib/settings";
import { closeDb } from "@/db";

async function main() {
  if (!(await isWooConfigured())) {
    console.error("✗ WooCommerce is not configured (no read-only keys).");
    process.exit(1);
  }
  console.log("→ Recovering contact details from order billing…");
  const r = await syncContacts();
  console.log(`✓ done — ${r.contacts} contact upserts across ${r.pages} pages`);
  await closeDb();
}

main().catch((err) => {
  console.error("✗ backfill:contacts failed:", err);
  process.exit(1);
});
