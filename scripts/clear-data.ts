/**
 * Remove all synced + computed data (incl. the demo seed) so you can sync a real
 * store from scratch. KEEPS credentials (settings) and connection status.
 * Run with: pnpm db:clear-data
 */
import { dbReadyNow, getClient, closeDb } from "@/db";

async function main() {
  await dbReadyNow();
  const client = getClient();
  await client.query(`TRUNCATE
    woo_orders, woo_order_items, woo_customers, woo_products, woo_categories, woo_product_categories,
    customer_metrics, customer_product_stats, product_replenishment, category_replenishment,
    cohort_retention, product_affinity,
    segments, segment_members,
    omnisend_push_state, omnisend_push_log,
    sync_runs, sync_state`);
  console.log("✓ data cleared — credentials & connection status kept");
  await closeDb();
}

main().catch((err) => {
  console.error("✗ clear-data failed:", err);
  process.exit(1);
});
