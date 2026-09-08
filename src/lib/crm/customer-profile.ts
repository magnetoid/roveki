/**
 * Customer 360 profile data — gathers everything for one customer from the
 * existing analytics + raw tables (plus CRM ownership). Keyed by customerKey
 * (normalized email), which is how customer_metrics and woo_orders join.
 */
import { getClient } from "@/db";
import { customerKeyMatchSql } from "./alias";
import { healthBaseScore, healthStatusOf, engagementHealthAdjustment } from "@/lib/analytics/scoring";
import { REFUND_EXVAT_SQL, netLineTotalSql } from "@/lib/analytics/config";

export interface ProfileSummary {
  customerKey: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  wooCustomerId: number | null;
  ordersCount: number | null;
  paidOrdersCount: number | null;
  totalSpent: string | null;
  aov: string | null;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  recencyDays: string | null;
  frequency365: number | null;
  medianInterpurchaseDays: string | null;
  predictedNextOrderAt: string | null;
  daysUntilDue: string | null;
  reorderStatus: string | null;
  rScore: number | null;
  fScore: number | null;
  mScore: number | null;
  rfmScore: string | null;
  rfmSegment: string | null;
  lifecycleStage: string | null;
  frequencyBand: string | null;
  clv: string | null;
  predictedClv: string | null;
  churnRisk: number | null;
  cohortMonth: string | null;
  ownerUserId: number | null;
  ownerName: string | null;
  customerType: string | null;
  whatsapp: string | null;
  agreedPricing: string | null;
  accountStatusOverride: string | null;
  pipelineStage: string | null;
}

export interface ProfileOrderLine {
  productId: number | null;
  name: string | null;
  brand: string | null;
  quantity: number | null;
  total: string | null; // ex-VAT line total
  cost: string | null; // unit cost if known
  category: string | null; // §4 primary Woo category name (LEFT JOIN; null if none)
}

export interface ProfileOrder {
  id: number;
  number: string | null;
  status: string | null;
  dateCreated: string | null;
  datePaid: string | null;
  itemsCount: number | null;
  totalIncVat: string | null;
  totalExVat: string | null;
  shippingMethod: string | null;
  paymentMethod: string | null;
  couponCodes: string[] | null;
  refundedTotal: string | null;
  createdVia: string | null;
  shipping: unknown; // §3 raw Woo shipping JSONB of this order
  grossProfit: number | null; // per-order, over costed lines
  marginPct: number | null;
  items: ProfileOrderLine[];
}

export interface ProfileProduct {
  productId: number;
  productName: string | null;
  brand: string | null;
  timesPurchased: number | null;
  totalQty: number | null;
  lastQty: number | null; // quantity on the most recent order containing this product
  totalSpent: string | null;
  lastPurchasedAt: string | null;
  medianIntervalDays: string | null;
  intervalsCount: number | null;
  predictedNextAt: string | null;
  dueStatus: string | null;
}

export interface ProfileBrand {
  brand: string;
  products: number;
  units: number | null;
  spent: string | null;
}

export interface HealthScore {
  score: number;
  status: "VIP" | "Healthy" | "Needs attention" | "At risk" | "Churned";
}

export interface ProfileContact {
  phone: string | null;
  company: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  postcode: string | null;
  country: string | null;
}

export interface ProfileProfitability {
  grossProfit: number; // revenueCovered - cost
  marginPct: number | null; // grossProfit / revenueCovered, %
  revenueCovered: number; // ex-VAT revenue of order lines that have a known cost
  coverage: number; // share of paid order lines with a known cost (0..1)
  refundsTotal: number; // sum of refunds over paid orders (inc-VAT, from woo_orders)
  refundsExVat: number; // the same refunds pro-rated to ex-VAT — the deductible against grossProfit
  grossRevenue: number; // inc-VAT order total over paid orders — the matching basis for refundsTotal
  discountsTotal: number; // sum of discount_total over paid orders
  netProfit: number; // grossProfit - refundsExVat (both ex-VAT)
  shippingCollected: number; // §16 sum of shipping_total over paid orders (revenue, NOT a cost)
}

export interface ProductMargin {
  productId: number;
  name: string | null;
  revenue: number;
  grossProfit: number;
  marginPct: number | null;
}

export interface CrossSellItem {
  productId: number;
  name: string | null;
  lift: number | null;
  confidence: number | null; // P(buys this | buys the anchor), 0..1
  anchorId: number | null; // the product they already buy that drives this rec
  anchorName: string | null;
  price: string | null; // recommended product's list price (upsell value)
}

export interface ClinicMate {
  customerKey: string;
  name: string;
  totalSpent: string | null;
}

export interface DuplicateContact {
  customerKey: string;
  name: string;
  reason: string; // why we think it's the same person/clinic
}

export interface CustomerProfile {
  summary: ProfileSummary;
  contact: ProfileContact | null;
  orders: ProfileOrder[];
  products: ProfileProduct[];
  brands: ProfileBrand[];
  health: HealthScore;
  profitability: ProfileProfitability | null;
  productMargins: ProductMargin[]; // products with a known cost, by gross profit desc
  crossSell: CrossSellItem[]; // high-lift partners they haven't bought (§5)
  clinicMates: ClinicMate[]; // other contacts at the same clinic/company (§23)
  possibleDuplicates: DuplicateContact[]; // likely same person/clinic, different email (§23)
  engagement: { status: string | null; omnisendUpdatedAt: string | null; lastTrackingAt: string | null };
}

/** Heuristic 0–100 health score (§12): RFM base + overdue penalty, adjusted by
 * margin, refund rate and product variety when those signals are available. */
export function computeHealth(
  s: ProfileSummary,
  extras?: {
    marginPct?: number | null;
    refundRate?: number;
    productVariety?: number;
    engagement?: { status: string | null; omnisendUpdatedAt: string | Date | null } | null;
  },
): HealthScore {
  // Base score (RFM + overdue) is shared with the persisted recompute health.
  let score = healthBaseScore(s.rScore ?? 0, s.fScore ?? 0, s.mScore ?? 0, s.reorderStatus ?? "");

  // Per-view extras refine the score on the profile (not persisted).
  if (extras) {
    if (extras.marginPct != null) score += extras.marginPct >= 35 ? 5 : extras.marginPct < 10 ? -5 : 0;
    if (extras.refundRate != null && extras.refundRate > 0.1) score -= 10;
    if (extras.productVariety != null && extras.productVariety >= 5) score += 5;
    // Email engagement (§12): 0 when no Omnisend row → behaviour-preserving.
    if (extras.engagement)
      score += engagementHealthAdjustment({
        status: extras.engagement.status,
        omnisendUpdatedAt: extras.engagement.omnisendUpdatedAt,
      });
  }
  score = Math.max(0, Math.min(100, score));
  return { score, status: healthStatusOf(score, s.rfmSegment, s.frequencyBand) };
}

export async function getCustomerProfile(
  customerKey: string,
): Promise<CustomerProfile | null> {
  const client = getClient();

  const { rows: summaryRows } = await client.query<ProfileSummary>(
    `SELECT m.customer_key AS "customerKey", m.email, m.first_name AS "firstName",
            m.last_name AS "lastName", m.woo_customer_id AS "wooCustomerId",
            m.orders_count AS "ordersCount", m.paid_orders_count AS "paidOrdersCount",
            m.total_spent AS "totalSpent", m.aov, m.first_order_at AS "firstOrderAt",
            m.last_order_at AS "lastOrderAt", m.recency_days AS "recencyDays",
            m.frequency365 AS "frequency365",
            m.median_interpurchase_days AS "medianInterpurchaseDays",
            m.predicted_next_order_at AS "predictedNextOrderAt",
            m.days_until_due AS "daysUntilDue", m.reorder_status AS "reorderStatus",
            m.r_score AS "rScore", m.f_score AS "fScore", m.m_score AS "mScore",
            m.rfm_score AS "rfmScore", m.rfm_segment AS "rfmSegment",
            m.lifecycle_stage AS "lifecycleStage", m.frequency_band AS "frequencyBand",
            m.clv, m.predicted_clv AS "predictedClv", m.churn_risk AS "churnRisk",
            m.cohort_month AS "cohortMonth",
            o.assigned_user_id AS "ownerUserId", u.name AS "ownerName",
            cp.customer_type AS "customerType", cp.whatsapp,
            cp.agreed_pricing AS "agreedPricing",
            cp.account_status_override AS "accountStatusOverride",
            cp.pipeline_stage AS "pipelineStage"
     FROM customer_metrics m
     LEFT JOIN customer_ownership o ON o.customer_key = m.customer_key
     LEFT JOIN users u ON u.id = o.assigned_user_id
     LEFT JOIN customer_profile cp ON cp.customer_key = m.customer_key
     WHERE m.customer_key = $1
     LIMIT 1`,
    [customerKey],
  );
  const summary = summaryRows[0];
  if (!summary) return null;

  const { rows: contactRows } = await client.query<ProfileContact>(
    `SELECT phone, company, address1, address2, city, state, postcode, country
     FROM customer_contact WHERE customer_key = $1 LIMIT 1`,
    [customerKey],
  );
  const contact = contactRows[0] ?? null;

  const { rows: orderRows } = await client.query<Omit<ProfileOrder, "grossProfit" | "marginPct" | "items">>(
    `SELECT o.id, o.number, o.status, o.date_created AS "dateCreated",
            o.date_paid AS "datePaid", o.items_count AS "itemsCount",
            o.total AS "totalIncVat",
            COALESCE((SELECT SUM(i.total) FROM woo_order_items i WHERE i.order_id = o.id), 0) AS "totalExVat",
            o.shipping_method AS "shippingMethod", o.payment_method AS "paymentMethod",
            o.coupon_codes AS "couponCodes", o.refunded_total AS "refundedTotal",
            o.created_via AS "createdVia", o.shipping
     FROM woo_orders o
     WHERE ${customerKeyMatchSql("o.email_normalized", "$1")}
     -- NULLS LAST, deliberately. date_created is nullable — the order-details
     -- upsert can leave a skeleton row with no date — and plain DESC is DESC
     -- NULLS FIRST in Postgres, so those dateless skeletons headed the customer's
     -- order history. It also lets the (email_normalized, date_created DESC NULLS
     -- LAST) index in 0098 answer this, which the unqualified DESC could not:
     -- the declared ordering has to match exactly. Same call as 0095 made for
     -- /orders. The id tiebreak keeps same-timestamp orders stably ordered.
     ORDER BY o.date_created DESC NULLS LAST, o.id DESC`,
    [customerKey],
  );

  const { rows: orderItemRows } = await client.query<{
    orderId: number;
    productId: number | null;
    name: string | null;
    brand: string | null;
    quantity: number | null;
    total: string | null;
    cost: string | null;
    category: string | null;
  }>(
    `SELECT i.order_id AS "orderId", i.product_id AS "productId", i.name, p.brand,
            i.quantity, i.total, pc.cost,
            (SELECT wc.name FROM woo_product_categories wpc
               JOIN woo_categories wc ON wc.id = wpc.category_id
              WHERE wpc.product_id = i.product_id
              ORDER BY wc.id LIMIT 1) AS category
     FROM woo_order_items i
     JOIN woo_orders o ON o.id = i.order_id
     LEFT JOIN product_cost pc ON pc.product_id = i.product_id
     LEFT JOIN woo_products p ON p.id = i.product_id
     WHERE ${customerKeyMatchSql("o.email_normalized", "$1")}
     ORDER BY i.order_id, i.id`,
    [customerKey],
  );
  const itemsByOrder = new Map<number, ProfileOrderLine[]>();
  for (const r of orderItemRows) {
    const arr = itemsByOrder.get(r.orderId) ?? [];
    arr.push({ productId: r.productId, name: r.name, brand: r.brand, quantity: r.quantity, total: r.total, cost: r.cost, category: r.category });
    itemsByOrder.set(r.orderId, arr);
  }
  const orders: ProfileOrder[] = orderRows.map((o) => {
    const items = itemsByOrder.get(o.id) ?? [];
    let revCovered = 0;
    let cost = 0;
    let anyCost = false;
    for (const it of items) {
      if (it.cost != null) {
        anyCost = true;
        revCovered += Number(it.total) || 0;
        cost += (Number(it.quantity) || 0) * (Number(it.cost) || 0);
      }
    }
    const grossProfit = anyCost ? revCovered - cost : null;
    const marginPct = anyCost && revCovered > 0 ? ((grossProfit as number) / revCovered) * 100 : null;
    return { ...o, grossProfit, marginPct, items };
  });

  const pProducts = client.query<ProfileProduct>(
    `SELECT s.product_id AS "productId", s.product_name AS "productName", p.brand,
            s.times_purchased AS "timesPurchased", s.total_qty AS "totalQty",
            (SELECT i.quantity FROM woo_order_items i
               JOIN woo_orders o2 ON o2.id = i.order_id
              WHERE ${customerKeyMatchSql("o2.email_normalized", "$1")} AND i.product_id = s.product_id
              ORDER BY o2.date_created DESC NULLS LAST, i.id DESC LIMIT 1) AS "lastQty",
            s.total_spent AS "totalSpent", s.last_purchased_at AS "lastPurchasedAt",
            s.median_interval_days AS "medianIntervalDays",
            s.intervals_count AS "intervalsCount", s.predicted_next_at AS "predictedNextAt",
            s.due_status AS "dueStatus"
     FROM customer_product_stats s
     LEFT JOIN woo_products p ON p.id = s.product_id
     WHERE s.customer_key = $1
     ORDER BY s.times_purchased DESC, s.total_spent DESC`,
    [customerKey],
  );

  const pBrands = client.query<ProfileBrand>(
    `SELECT COALESCE(NULLIF(p.brand, ''), '—') AS brand, COUNT(*)::int AS products,
            SUM(s.total_qty)::int AS units, SUM(s.total_spent) AS spent
     FROM customer_product_stats s
     LEFT JOIN woo_products p ON p.id = s.product_id
     WHERE s.customer_key = $1
     GROUP BY 1
     ORDER BY spent DESC NULLS LAST`,
    [customerKey],
  );

  const pProfit = client.query<{
    revenue_covered: string;
    cost: string;
    lines_with_cost: number;
    lines: number;
  }>(
    // NET on BOTH sides, the same construction as the product-margin query
    // below — because these two panels sit on the same screen and were giving
    // opposite answers about the same customer.
    //
    // This used to sum raw `i.total` for revenue and `i.quantity * cost` for
    // cost, then subtract the whole customer's ex-VAT refund from the result.
    // Two errors compounding:
    //   1. COST was charged on units that came back. A returned item costs
    //      nothing — it is back on the shelf.
    //   2. The refund was effectively deducted TWICE over. `revenue_covered`
    //      was gross (it still contained the refunded revenue), and the
    //      subtraction that followed used the refund total across ALL of the
    //      customer's lines, costed or not — so with partial cost coverage it
    //      charged refunds belonging to uncosted products against the profit of
    //      the costed ones.
    // On the repo's own fixture (£1000 order, £400 refunded, one costed line)
    // the card rendered "Net profit £0" while the panel directly beneath it
    // reported £240 for the same product. £240 is right.
    //
    // netLineTotalSql() holds a window function, which Postgres refuses inside
    // an aggregate, so it is projected in a CTE and summed outside. product_cost
    // is joined AFTER the netting: joining it inside would drop uncosted lines
    // from the partition and hand their share of the refund to the costed ones.
    `WITH lines AS (
       SELECT i.product_id,
              ${netLineTotalSql("o", "i")} AS net,
              i.quantity * COALESCE(${netLineTotalSql("o", "i")} / NULLIF(i.total::numeric, 0), 1) AS net_qty
         FROM woo_order_items i
         JOIN woo_orders o ON o.id = i.order_id
        WHERE ${customerKeyMatchSql("o.email_normalized", "$1")} AND o.status IN ('completed','processing')
     )
     SELECT
       COALESCE(SUM(l.net) FILTER (WHERE pc.cost IS NOT NULL), 0) AS revenue_covered,
       COALESCE(SUM(l.net_qty * pc.cost) FILTER (WHERE pc.cost IS NOT NULL), 0) AS cost,
       COUNT(*) FILTER (WHERE pc.cost IS NOT NULL)::int AS lines_with_cost,
       COUNT(*)::int AS lines
     FROM lines l
     LEFT JOIN product_cost pc ON pc.product_id = l.product_id`,
    [customerKey],
  );
  const pAdj = client.query<{ refunds: string; refunds_exvat: string; discounts: string; gross_revenue: string }>(
    `SELECT COALESCE(SUM(refunded_total), 0) AS refunds,
            COALESCE(SUM(${REFUND_EXVAT_SQL}), 0) AS refunds_exvat,
            COALESCE(SUM(discount_total), 0) AS discounts,
            COALESCE(SUM(total), 0) AS gross_revenue
     FROM woo_orders WHERE ${customerKeyMatchSql("email_normalized", "$1")} AND status IN ('completed','processing')`,
    [customerKey],
  );
  const pShip = client.query<{ shipping_collected: string }>(
    `SELECT COALESCE(SUM(shipping_total), 0) AS shipping_collected
     FROM woo_orders WHERE ${customerKeyMatchSql("email_normalized", "$1")} AND status IN ('completed','processing')`,
    [customerKey],
  );

  const [{ rows: products }, { rows: brands }, { rows: profitRows }, { rows: adjRows }, { rows: shipRows }] =
    await Promise.all([pProducts, pBrands, pProfit, pAdj, pShip]);

  const pr = profitRows[0];
  let profitability: ProfileProfitability | null = null;
  if (pr && Number(pr.lines_with_cost) > 0) {
    const revenueCovered = Number(pr.revenue_covered);
    const cost = Number(pr.cost);
    const grossProfit = revenueCovered - cost;
    const refundsTotal = Number(adjRows[0]?.refunds ?? 0);
    const refundsExVat = Number(adjRows[0]?.refunds_exvat ?? 0);
    const discountsTotal = Number(adjRows[0]?.discounts ?? 0);
    const grossRevenue = Number(adjRows[0]?.gross_revenue ?? 0);
    profitability = {
      grossProfit,
      revenueCovered,
      marginPct: revenueCovered > 0 ? (grossProfit / revenueCovered) * 100 : null,
      coverage: Number(pr.lines) > 0 ? Number(pr.lines_with_cost) / Number(pr.lines) : 0,
      refundsTotal,
      refundsExVat,
      grossRevenue,
      discountsTotal,
      // Refunds are ALREADY netted out of both revenue and cost by the query
      // above, so there is nothing left to subtract here. It used to subtract
      // `refundsExVat` a second time, on top of a gross revenue figure and a
      // cost that still charged for returned units. The displayed "after £X
      // refunds" caption stays — the refunds genuinely are accounted for, just
      // per line rather than as a lump at the end.
      netProfit: grossProfit,
      shippingCollected: Number(shipRows[0]?.shipping_collected ?? 0),
    };
  }

  const { rows: marginRows } = await client.query<{
    productId: number;
    name: string | null;
    revenue: string;
    cost: string;
  }>(
    // NET of refunds, on both sides. This panel sits directly below the
    // customer's Products table, which reads customer_product_stats — built
    // with netLineTotalSql(). Summing raw i.total here made the two disagree on
    // the same customer and the same product: a £500 order with £400 refunded
    // showed £100 spent in the table and £400 gross profit at 80% in "Most
    // profitable" below it, so a product they sent back could top the list.
    //
    // netLineTotalSql() contains a window function, which Postgres refuses
    // inside an aggregate — so it is projected in a CTE and summed outside.
    // Cost moves to the same basis via the refund-adjusted quantity, the same
    // construction the recompute uses for net_units.
    // product_cost is joined AFTER the netting, not before. netLineTotalSql
    // pro-rates the order's refund by each line's share of
    // SUM(i.total) OVER (PARTITION BY o.id) — so that partition has to contain
    // every line of the order. Joining product_cost inside the CTE would drop
    // the uncosted lines from the partition and hand their share of the refund
    // to the costed ones, quietly overstating the refund against exactly the
    // products this panel ranks.
    `WITH lines AS (
       SELECT i.product_id, i.name,
              ${netLineTotalSql("o", "i")} AS net,
              i.quantity * COALESCE(${netLineTotalSql("o", "i")} / NULLIF(i.total::numeric, 0), 1) AS net_qty
         FROM woo_order_items i
         JOIN woo_orders o ON o.id = i.order_id
        WHERE ${customerKeyMatchSql("o.email_normalized", "$1")} AND o.status IN ('completed','processing')
     )
     SELECT l.product_id AS "productId", MAX(l.name) AS name,
            SUM(l.net) AS revenue, SUM(l.net_qty * pc.cost) AS cost
       FROM lines l
       JOIN product_cost pc ON pc.product_id = l.product_id
      GROUP BY l.product_id`,
    [customerKey],
  );
  const productMargins: ProductMargin[] = marginRows
    .map((r) => {
      const revenue = Number(r.revenue) || 0;
      const grossProfit = revenue - (Number(r.cost) || 0);
      return {
        productId: r.productId,
        name: r.name,
        revenue,
        grossProfit,
        marginPct: revenue > 0 ? (grossProfit / revenue) * 100 : null,
      };
    })
    .sort((a, b) => b.grossProfit - a.grossProfit);

  // Cross-sell (§5): for each product the customer hasn't bought, the strongest
  // affinity link from a product they DO buy (the "anchor"), plus its price.
  const pCrossSell = client.query<CrossSellItem>(
    `SELECT * FROM (
       SELECT DISTINCT ON (pa.product_b)
              pa.product_b AS "productId",
              pa.product_b_name AS name,
              pa.lift::numeric AS lift,
              pa.confidence::numeric AS confidence,
              pa.product_a AS "anchorId",
              s.product_name AS "anchorName",
              wp.price AS price
       FROM product_affinity pa
       JOIN customer_product_stats s ON s.product_id = pa.product_a AND s.customer_key = $1
       LEFT JOIN woo_products wp ON wp.id = pa.product_b
       WHERE pa.product_b NOT IN (
         SELECT product_id FROM customer_product_stats WHERE customer_key = $1 AND product_id IS NOT NULL
       )
         AND pa.product_b_name IS NOT NULL
         AND pa.pair_count >= 3      -- enough co-purchases to be reliable
         AND pa.lift::numeric > 1    -- genuinely associated, not just popular
       ORDER BY pa.product_b, pa.confidence::numeric DESC NULLS LAST
     ) t
     ORDER BY confidence DESC NULLS LAST   -- rank by attach rate (sales-actionable)
     LIMIT 6`,
    [customerKey],
  );

  const pClinicMates = client.query<ClinicMate>(
    `SELECT cc.customer_key AS "customerKey",
            COALESCE(NULLIF(TRIM(COALESCE(m.first_name,'')||' '||COALESCE(m.last_name,'')),''), m.email, cc.customer_key) AS name,
            m.total_spent AS "totalSpent"
     FROM customer_contact cc
     JOIN customer_metrics m ON m.customer_key = cc.customer_key
     WHERE cc.company IS NOT NULL
       AND lower(trim(cc.company)) = lower(trim((SELECT company FROM customer_contact WHERE customer_key = $1)))
       AND cc.customer_key <> $1
     ORDER BY m.total_spent DESC, m.customer_key
     LIMIT 10`,
    [customerKey],
  );

  // Possible duplicates (§23) — same person/clinic under a different email:
  // a shared phone number, or the same clinic + surname.
  const pDupes = client.query<DuplicateContact>(
    `WITH self AS (
       SELECT cc.phone, cc.company, m.last_name
       FROM customer_contact cc
       JOIN customer_metrics m ON m.customer_key = cc.customer_key
       WHERE cc.customer_key = $1
     )
     SELECT m.customer_key AS "customerKey",
            COALESCE(NULLIF(TRIM(COALESCE(m.first_name,'')||' '||COALESCE(m.last_name,'')),''), m.email, m.customer_key) AS name,
            CASE WHEN cc.phone IS NOT NULL AND cc.phone = self.phone THEN 'Shares a phone number'
                 ELSE 'Same clinic & surname' END AS reason
     FROM customer_contact cc
     JOIN customer_metrics m ON m.customer_key = cc.customer_key
     CROSS JOIN self
     WHERE cc.customer_key <> $1
       AND (
         (cc.phone IS NOT NULL AND cc.phone = self.phone)
         OR (cc.company IS NOT NULL AND self.company IS NOT NULL AND cc.company = self.company
             AND m.last_name IS NOT NULL AND self.last_name IS NOT NULL
             AND lower(m.last_name) = lower(self.last_name))
       )
     ORDER BY reason
     LIMIT 5`,
    [customerKey],
  );

  // Independent reads — run them concurrently (Neon HTTP issues one request each).
  const [{ rows: crossSell }, { rows: clinicMates }, { rows: possibleDuplicates }, { rows: engRows }, { rows: trackRows }] = await Promise.all([
    pCrossSell,
    pClinicMates,
    pDupes,
    client.query<{ status: string | null; omnisendUpdatedAt: string | null }>(
      `SELECT status, omnisend_updated_at AS "omnisendUpdatedAt"
         FROM omnisend_contacts WHERE customer_key = $1 LIMIT 1`,
      [customerKey],
    ),
    client.query<{ lastTrackingAt: string | null }>(
      `SELECT MAX(created_at) AS "lastTrackingAt"
         FROM tracking_events WHERE customer_key = $1`,
      [customerKey],
    ),
  ]);
  const engagement = {
    status: engRows[0]?.status ?? null,
    omnisendUpdatedAt: engRows[0]?.omnisendUpdatedAt ?? null,
    lastTrackingAt: trackRows[0]?.lastTrackingAt ?? null,
  };

  // Refunds are inc-VAT (woo_orders.refunded_total), so divide by inc-VAT gross
  // revenue over the same paid orders — NOT summary.totalSpent, which is ex-VAT
  // (mixing the two over-penalised the health score near the threshold).
  const refundRate =
    profitability && profitability.grossRevenue > 0
      ? profitability.refundsTotal / profitability.grossRevenue
      : 0;
  const health = computeHealth(summary, {
    marginPct: profitability?.marginPct ?? null,
    refundRate,
    productVariety: products.length,
    engagement: { status: engagement.status, omnisendUpdatedAt: engagement.omnisendUpdatedAt },
  });

  return {
    summary,
    contact,
    orders,
    products,
    brands,
    health,
    engagement,
    profitability,
    productMargins,
    crossSell,
    clinicMates,
    possibleDuplicates,
  };
}
