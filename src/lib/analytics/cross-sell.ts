// src/lib/analytics/cross-sell.ts
//
// Store-wide cross-sell opportunity board. Turns the already-computed
// product_affinity (market-basket support/confidence/lift) into a ranked list of
// concrete actions: "customers who buy ANCHOR but not PARTNER — N accounts,
// ~£X of latent revenue". Pure SQL — a deterministic recommendation, not a black
// box. The per-customer version already lives on the customer profile (crossSell);
// this aggregates the same signal across the base.
import { getClient } from "@/db";
import { cached } from "@/lib/cache";
import { isRecomputeRunning } from "@/lib/analytics/recompute";

export interface CrossSellOpportunity {
  anchorId: number;
  anchorName: string | null;
  recommendId: number;
  recommendName: string | null;
  lift: number;
  confidence: number | null;
  pairCount: number;
  /** Customers who bought the anchor but NOT the partner (the latent audience). */
  reach: number;
  /** reach × partner price — an estimate, shown as such (null when no price). */
  latentRevenue: number | null;
  recommendPrice: number | null;
}

/**
 * Top cross-sell opportunities, ranked by tangible latent revenue (reach × price),
 * then by lift. Only statistically meaningful pairs count (pair_count ≥ 3, lift > 1
 * — the same reliability floor the profile cross-sell uses) and only those with a
 * real unbought audience (reach > 0).
 */
export async function crossSellOpportunities(limit = 12): Promise<CrossSellOpportunity[]> {
  // `limit` MUST be in the key: /analytics asks for 12 and /insights for 8, so a
  // shared key would have the two pages serving each other's row counts.
  // Guarded because it reads customer_product_stats and product_affinity, both
  // TRUNCATEd by recompute.
  if (await isRecomputeRunning()) return crossSellOpportunitiesUncached(limit);
  return cached(`analytics:crosssell:${limit}`, 1800, () => crossSellOpportunitiesUncached(limit));
}

async function crossSellOpportunitiesUncached(limit = 12): Promise<CrossSellOpportunity[]> {
  const c = getClient();
  const { rows } = await c.query<CrossSellOpportunity>(
    `WITH opp AS (
        SELECT pa.product_a AS "anchorId",
               wa.name AS "anchorName",
               pa.product_b AS "recommendId",
               pa.product_b_name AS "recommendName",
               pa.lift::numeric AS lift,
               pa.confidence::numeric AS confidence,
               pa.pair_count AS "pairCount",
               wb.price::numeric AS "recommendPrice"
          FROM product_affinity pa
          LEFT JOIN woo_products wa ON wa.id = pa.product_a
          LEFT JOIN woo_products wb ON wb.id = pa.product_b
         WHERE pa.pair_count >= 3
           AND pa.lift::numeric > 1
           AND pa.product_b_name IS NOT NULL
      ),
      -- How many customers hold each product. One pass, one group per product.
      owners AS (
        SELECT product_id, count(*)::int AS n
          FROM customer_product_stats
         GROUP BY product_id
      ),
      -- How many hold BOTH halves of a pair. Note this is co-occurrence over
      -- CUSTOMERS; product_affinity.pair_count is co-occurrence over ORDERS, so
      -- it cannot be reused here — someone who bought the two items on separate
      -- visits owns both but was never counted as a pair.
      pair_owners AS (
        SELECT sa.product_id AS a, sb.product_id AS b, count(*)::int AS n
          FROM customer_product_stats sa
          JOIN customer_product_stats sb
            ON sb.customer_key = sa.customer_key AND sb.product_id <> sa.product_id
         GROUP BY 1, 2
      ),
      -- reach = "holds the anchor" minus "holds both", which is exactly the
      -- anti-join this used to spell out per pair. (customer_key, product_id) is
      -- unique, so each customer contributes at most one row per product and the
      -- two formulations agree row for row — verified against the old query
      -- across all 18,348 qualifying pairs, 0 mismatches.
      --
      -- The old shape walked every buyer of every anchor and ran a NOT EXISTS
      -- for each, ~9M index probes, to then keep 12 rows: 35s, and it sat in the
      -- Promise.all behind BOTH /analytics and /insights, so it alone decided how
      -- long those pages took. This is ~1.6s.
      reach AS (
        SELECT o."anchorId", o."recommendId",
               (oa.n - COALESCE(po.n, 0))::int AS reach
          FROM opp o
          JOIN owners oa ON oa.product_id = o."anchorId"
          LEFT JOIN pair_owners po ON po.a = o."anchorId" AND po.b = o."recommendId"
      )
      SELECT o."anchorId", o."anchorName", o."recommendId", o."recommendName",
             o.lift::float8 AS lift, o.confidence::float8 AS confidence, o."pairCount",
             r.reach,
             o."recommendPrice"::float8 AS "recommendPrice",
             CASE WHEN o."recommendPrice" IS NOT NULL
                  THEN round(r.reach * o."recommendPrice")::float8 END AS "latentRevenue"
        FROM opp o JOIN reach r ON r."anchorId" = o."anchorId" AND r."recommendId" = o."recommendId"
       WHERE r.reach > 0
       ORDER BY "latentRevenue" DESC NULLS LAST, o.lift DESC
       LIMIT $1`,
    [limit],
  );
  return rows.map((r) => ({
    ...r,
    lift: Number(r.lift),
    confidence: r.confidence === null ? null : Number(r.confidence),
    pairCount: Number(r.pairCount),
    reach: Number(r.reach),
    latentRevenue: r.latentRevenue === null ? null : Number(r.latentRevenue),
    recommendPrice: r.recommendPrice === null ? null : Number(r.recommendPrice),
  }));
}
