/** Product 360 data layer: everything about one product — sales, cadence, who
 * buys it (top buyers), recent orders, and cross-sell affinity. Raw SQL via the
 * dual-mode client, mirroring customer-profile.ts. */
import { getClient } from "@/db";
import { z } from "zod";
import { defaultAnalyticsConfig as cfg } from "@/lib/analytics/config";

export interface ProductSummary {
  productId: number;
  name: string | null;
  sku: string | null;
  brand: string | null;
  unitsSold: number;
  revenue: number;
  buyersCount: number;
  repeatBuyersCount: number;
  medianCycleDays: number | null;
  cost: number | null;
  marginPct: number | null;
}

export interface ProductBasics {
  description: string | null;
  shortDescription: string | null;
  stockQuantity: number | null;
  stockStatus: string | null;
  manageStock: boolean | null;
  price: number | null;
  regularPrice: number | null;
  categories: Array<{ id: number; name: string }>;
  status: string | null;
  syncedAt: string | Date | null;
  /** Primary product image URL from WooCommerce (raw.images[0].src), if any. */
  imageUrl: string | null;
}

export interface ProductBuyer {
  customerKey: string;
  name: string;
  qty: number;
  spent: number;
  timesPurchased: number;
  lastPurchasedAt: string | Date | null;
  dueStatus: string | null;
}

export interface ProductOrderRow {
  orderId: number;
  number: string | null;
  date: string | Date | null;
  status: string | null;
  customerKey: string | null;
  customerName: string;
  qty: number;
  total: number;
}

export interface CrossSellRow {
  productId: number;
  name: string | null;
  lift: number | null;
  pairCount: number;
}

export interface ProductTrendPoint {
  x: string;
  units: number;
}

export interface ProductProfile {
  summary: ProductSummary;
  basics: ProductBasics;
  topBuyers: ProductBuyer[];
  recentOrders: ProductOrderRow[];
  crossSell: CrossSellRow[];
  trend: ProductTrendPoint[];
}

const wooProductRawSchema = z
  .object({
    description: z.string().optional(),
    short_description: z.string().optional(),
    stock_quantity: z.union([z.coerce.number(), z.null()]).optional(),
    stock_status: z.string().optional(),
    manage_stock: z.boolean().optional(),
    images: z
      .array(z.object({ src: z.string().optional() }).passthrough())
      .optional(),
  })
  .passthrough();

function stripHtml(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || null;
}

export async function getProductProfile(productId: number): Promise<ProductProfile | null> {
  const c = getClient();

  const { rows: sumRows } = await c.query<ProductSummary>(
    `SELECT pr.product_id AS "productId", pr.name, pr.sku, pr.brand,
            pr.units_sold::int AS "unitsSold", pr.revenue::float8 AS revenue,
            pr.buyers_count::int AS "buyersCount", pr.repeat_buyers_count::int AS "repeatBuyersCount",
            pr.median_cycle_days::float8 AS "medianCycleDays", pc.cost::float8 AS cost,
            -- net_units, NOT units_sold. pr.revenue is net of refunds, so
            -- charging cost against the gross quantity subtracts a full-price
            -- cost of goods from a refund-reduced revenue: the £1,000-sales /
            -- £400-refunded / £6-cost product reads 0% here and 40% on Deep
            -- Dive. Same expression as deepdive.ts, deliberately.
            -- units_sold above is untouched: the card means what shipped.
            CASE WHEN pc.cost IS NOT NULL AND pr.revenue::numeric > 0
                 THEN round(100.0 * (pr.revenue::numeric - pc.cost::numeric * pr.net_units) / pr.revenue::numeric)::int END AS "marginPct"
       FROM product_replenishment pr
       LEFT JOIN product_cost pc ON pc.product_id = pr.product_id
      WHERE pr.product_id = $1
      LIMIT 1`,
    [productId],
  );
  if (sumRows.length === 0) return null;
  const summary = sumRows[0];

  const { rows: basicRows } = await c.query<{
    status: string | null;
    price: number | null;
    regularPrice: number | null;
    syncedAt: string | Date | null;
    raw: unknown;
    categories: unknown;
  }>(
    `SELECT wp.status,
            wp.price::float8 AS price,
            wp.regular_price::float8 AS "regularPrice",
            wp.synced_at AS "syncedAt",
            wp.raw,
            COALESCE(
              json_agg(
                DISTINCT jsonb_build_object('id', wc.id, 'name', wc.name)
              ) FILTER (WHERE wc.id IS NOT NULL),
              '[]'::json
            ) AS categories
       FROM woo_products wp
       LEFT JOIN woo_product_categories wpc ON wpc.product_id = wp.id
       LEFT JOIN woo_categories wc ON wc.id = wpc.category_id
      WHERE wp.id = $1
      GROUP BY wp.id`,
    [productId],
  );
  const basicRow = basicRows[0];
  const parsedRaw = wooProductRawSchema.safeParse(basicRow?.raw);
  const raw = parsedRaw.success ? parsedRaw.data : null;
  const categorySchema = z.array(z.object({ id: z.number(), name: z.string() }));
  const parsedCategories = categorySchema.safeParse(basicRow?.categories);
  const basics: ProductBasics = {
    description: stripHtml(raw?.description),
    shortDescription: stripHtml(raw?.short_description),
    stockQuantity: raw?.stock_quantity ?? null,
    stockStatus: raw?.stock_status ?? null,
    manageStock: raw?.manage_stock ?? null,
    price: basicRow?.price ?? null,
    regularPrice: basicRow?.regularPrice ?? null,
    categories: parsedCategories.success ? parsedCategories.data : [],
    status: basicRow?.status ?? null,
    syncedAt: basicRow?.syncedAt ?? null,
    imageUrl: raw?.images?.find((img) => typeof img.src === "string" && img.src)?.src ?? null,
  };

  const { rows: buyers } = await c.query<ProductBuyer>(
    `SELECT s.customer_key AS "customerKey",
            COALESCE(NULLIF(TRIM(COALESCE(cm.first_name,'') || ' ' || COALESCE(cm.last_name,'')), ''), cm.email, s.customer_key) AS name,
            s.total_qty::int AS qty, s.total_spent::float8 AS spent, s.times_purchased::int AS "timesPurchased",
            s.last_purchased_at AS "lastPurchasedAt", s.due_status AS "dueStatus"
       FROM customer_product_stats s
       LEFT JOIN customer_metrics cm ON cm.customer_key = s.customer_key
      WHERE s.product_id = $1
      ORDER BY s.total_qty DESC NULLS LAST
      LIMIT 15`,
    [productId],
  );

  const { rows: orders } = await c.query<ProductOrderRow>(
    `SELECT oi.order_id AS "orderId", o.number, o.date_created AS date, o.status,
            o.email_normalized AS "customerKey",
            COALESCE(NULLIF(TRIM(COALESCE(cm.first_name,'') || ' ' || COALESCE(cm.last_name,'')), ''), cm.email, o.email_normalized) AS "customerName",
            oi.quantity::int AS qty, oi.total::float8 AS total
       FROM woo_order_items oi
       JOIN woo_orders o ON o.id = oi.order_id
       LEFT JOIN customer_metrics cm ON cm.customer_key = o.email_normalized
      WHERE oi.product_id = $1 AND o.date_created IS NOT NULL
      ORDER BY o.date_created DESC
      LIMIT 15`,
    [productId],
  );

  const { rows: cross } = await c.query<CrossSellRow>(
    `SELECT product_b AS "productId", product_b_name AS name, lift::float8 AS lift, pair_count::int AS "pairCount"
       FROM product_affinity
      WHERE product_a = $1
      ORDER BY lift DESC NULLS LAST
      LIMIT 10`,
    [productId],
  );

  // Units only. This carried a `revenue` column that was gross of refunds and
  // that nothing ever rendered — the page charts `units`. Netting it properly
  // would need a CTE over every line of each order (the refund pro-rates across
  // all of them, and this query filters to one product), which is real work for
  // a field with no reader. A wrong number sitting in a typed payload is an
  // invitation to plot it, so it is gone instead.
  const { rows: trendRows } = await c.query<{ x: string; units: number }>(
    `SELECT to_char(date_trunc('month', o.date_created AT TIME ZONE 'Europe/London'), 'YYYY-MM') AS x,
            coalesce(sum(oi.quantity), 0)::int AS units
       FROM woo_order_items oi
       JOIN woo_orders o ON o.id = oi.order_id
      WHERE oi.product_id = $1 AND o.status = ANY($2) AND o.date_created >= now() - interval '12 months'
      GROUP BY date_trunc('month', o.date_created AT TIME ZONE 'Europe/London')
      ORDER BY date_trunc('month', o.date_created AT TIME ZONE 'Europe/London')`,
    [productId, cfg.paidStatuses],
  );

  return {
    summary,
    basics,
    topBuyers: buyers,
    recentOrders: orders,
    crossSell: cross,
    trend: trendRows.map((t) => ({ x: t.x.slice(5), units: Number(t.units) })),
  };
}
