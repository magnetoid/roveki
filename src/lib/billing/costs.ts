/**
 * Per-product cost of goods (§16). Imported from CSV (product_id or sku, cost),
 * resolved against woo_products, and upserted into product_cost.
 */
import { sql } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { productCost } from "@/db/schema";

/** The on/off switch lives in its own import-free module so the client-side
 * settings nav can read it without pulling the database client into the bundle.
 * Re-exported here because server callers reach for it alongside the importer. */
export { COST_OF_GOODS_ENABLED, COST_OF_GOODS_DISABLED_REASON } from "./cost-of-goods";

export interface ImportResult {
  matched: number;
  unmatched: string[];
  invalid: number;
}

export interface CostCoverage {
  products: number;
  withCost: number;
}

/**
 * Normalize one cost cell to a `Number()`-parseable string.
 *
 * Handles both separator conventions: a comma followed by exactly 1–2 trailing
 * digits is a EUROPEAN DECIMAL ("12,50" = 12.50 — stripping it as a thousands
 * separator silently multiplied the cost by 100), including the dotted-thousands
 * form "1.234,56". Everything else treats commas as thousands ("1,299.00").
 * Junk passes through unparsed and fails the caller's Number() guard.
 */
export function normalizeCostText(raw: string): string {
  const s = raw.replace(/[£$€\s]/g, "").trim();
  if (/^\d+,\d{1,2}$/.test(s)) return s.replace(",", "."); // 12,50 → 12.50
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) return s.replace(/\./g, "").replace(",", "."); // 1.234,56 → 1234.56
  return s.replace(/,/g, ""); // 1,299.00 → 1299.00
}

/** Parse a CSV (optional header) and resolve each row to a product id.
 * Accepts `product_id,cost` or `sku,cost`. Returns rows to upsert + diagnostics. */
export async function importCostsCsv(csv: string, userId: number): Promise<ImportResult> {
  const client = getClient();
  const { rows: products } = await client.query<{ id: number; sku: string | null }>(
    `SELECT id, sku FROM woo_products`,
  );
  const idSet = new Set(products.map((p) => p.id));
  const skuToId = new Map<string, number>();
  for (const p of products) if (p.sku) skuToId.set(p.sku.trim().toLowerCase(), p.id);

  const resolved = new Map<number, string>(); // productId -> cost string (last wins)
  const unmatched: string[] = [];
  let invalid = 0;

  const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    // Split on the FIRST comma only: the key is a product id/SKU (no commas), and
    // everything after is the cost — so a thousands-separated value like `1,299.00`
    // (or a quoted `"1,299.00"`) isn't shattered into `1` the way split(",") did.
    const idx = line.indexOf(",");
    if (idx < 0) {
      invalid++;
      continue;
    }
    const key = line.slice(0, idx).trim();
    const costRaw = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
    // Skip a header row.
    //
    // The second cell used to have to be exactly `cost` — while the import page
    // documents the header as `product_id,unit_cost`. Anyone following the
    // instructions on screen had their header row counted as an INVALID data
    // row: a silent off-by-one in the result summary, on the one import that
    // makes every margin figure in the app appear. Accept what the UI tells
    // people to send, and the obvious variants.
    if (/^(product_id|sku|id)$/i.test(key) && /^(unit_)?cost(_(gbp|price))?$/i.test(costRaw)) continue;

    // A BLANK cost is invalid, not zero. `Number("")` is 0 — which is finite and
    // not negative, so it sailed through the guard below and upserted cost=0.00
    // OVER a real cost, counted itself as a success, and made that product's
    // margin read 100%. A half-filled column in a pasted sheet is the normal way
    // to hit this, so it must be rejected rather than silently destructive.
    const costText = normalizeCostText(costRaw);
    const cost = Number(costText);
    if (costText === "" || !Number.isFinite(cost) || cost < 0) {
      invalid++;
      continue;
    }

    let productId: number | undefined;
    const asNum = Number(key);
    if (Number.isInteger(asNum) && idSet.has(asNum)) productId = asNum;
    else productId = skuToId.get(key.toLowerCase());

    if (productId == null) {
      unmatched.push(key);
      continue;
    }
    resolved.set(productId, cost.toFixed(4));
  }

  if (resolved.size) {
    const db = await getDb();
    await db
      .insert(productCost)
      .values([...resolved].map(([productId, cost]) => ({ productId, cost, updatedBy: userId })))
      .onConflictDoUpdate({
        target: productCost.productId,
        set: { cost: sqlExcluded("cost"), updatedBy: userId, updatedAt: new Date() },
      });
  }

  return { matched: resolved.size, unmatched: unmatched.slice(0, 50), invalid };
}

// Reference EXCLUDED.<col> in an onConflict update.
function sqlExcluded(col: string) {
  return sql.raw(`excluded.${col}`);
}

export async function costCoverage(): Promise<CostCoverage> {
  const client = getClient();
  const { rows } = await client.query<{ products: number; with_cost: number }>(
    `SELECT (SELECT count(*)::int FROM woo_products) AS products,
            (SELECT count(*)::int FROM product_cost) AS with_cost`,
  );
  return { products: rows[0]?.products ?? 0, withCost: rows[0]?.with_cost ?? 0 };
}
