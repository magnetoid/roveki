/** Category 360 data layer: category-level rollup + who buys the category most.
 * The product list itself is fetched via listProducts({ categoryId }). */
import { getClient } from "@/db";

export interface CategorySummary {
  categoryId: number;
  name: string | null;
  productCount: number;
  buyersCount: number;
  repeatBuyersCount: number;
  unitsSold: number;
  revenue: number;
  medianCycleDays: number | null;
}

export interface CategoryBuyer {
  customerKey: string;
  name: string;
  qty: number;
  spent: number;
  products: number;
}

export interface CategoryProfile {
  summary: CategorySummary;
  topBuyers: CategoryBuyer[];
}

export async function getCategoryProfile(categoryId: number): Promise<CategoryProfile | null> {
  const c = getClient();

  const { rows: sumRows } = await c.query(
    `SELECT cr.category_id AS "categoryId", cr.name,
            cr.buyers_count::int AS "buyersCount", cr.repeat_buyers_count::int AS "repeatBuyersCount",
            cr.units_sold::int AS "unitsSold", cr.revenue::float8 AS revenue,
            cr.median_cycle_days::float8 AS "medianCycleDays",
            (SELECT count(*)::int FROM woo_product_categories pc WHERE pc.category_id = cr.category_id) AS "productCount"
       FROM category_replenishment cr
      WHERE cr.category_id = $1
      LIMIT 1`,
    [categoryId],
  );
  if (sumRows.length === 0) return null;
  const summary = sumRows[0] as unknown as CategorySummary;

  const { rows: buyers } = await c.query(
    `SELECT s.customer_key AS "customerKey",
            COALESCE(NULLIF(TRIM(COALESCE(cm.first_name,'') || ' ' || COALESCE(cm.last_name,'')), ''), cm.email, s.customer_key) AS name,
            sum(s.total_qty)::int AS qty,
            sum(s.total_spent::numeric)::float8 AS spent,
            count(*)::int AS products
       FROM customer_product_stats s
       JOIN woo_product_categories pc ON pc.product_id = s.product_id
       LEFT JOIN customer_metrics cm ON cm.customer_key = s.customer_key
      WHERE pc.category_id = $1
      GROUP BY s.customer_key, cm.first_name, cm.last_name, cm.email
      ORDER BY sum(s.total_qty) DESC NULLS LAST
      LIMIT 15`,
    [categoryId],
  );

  return { summary, topBuyers: buyers as unknown as CategoryBuyer[] };
}
