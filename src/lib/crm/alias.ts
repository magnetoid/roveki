/**
 * Reading a customer's orders AFTER a merge.
 *
 * `customer_aliases` maps a merged-away key to the surviving one. The recompute
 * pipeline honours it (see `foldedCk` in analytics/recompute.ts), so every
 * DERIVED figure — total spent, order count, RFM, segments — already counts the
 * duplicate's orders under the survivor.
 *
 * Raw reads of `woo_orders` did not. The mirror keeps re-importing the
 * duplicate's orders under their old email forever (that is by design: the store
 * is the source of truth and knows nothing about our merge), so a plain
 * `WHERE email_normalized = <survivor>` returns only the survivor's own orders.
 * The result was one page contradicting itself: a Contact-360 header reading
 * "3 orders · £350" from customer_metrics above an Orders panel listing one
 * £200 order, with profitability and product history computed over the £200.
 *
 * This is the seam that makes a raw read agree with the derived numbers. Use it
 * anywhere a query filters orders (or any customer-keyed store data) by a single
 * customer key.
 */

/**
 * SQL for the set of store-side keys that belong to `param` after merges — the
 * key itself plus every key merged into it.
 *
 * Written as an IN-list over an indexed column rather than the correlated
 * `foldedCk()` form used inside the recompute: that shape is fine when a CTE is
 * already scanning the whole table, but as a per-row predicate on a filtered
 * read it would defeat the index on `email_normalized`.
 *
 * Single level of aliasing, matching `foldedCk` exactly — merge re-points
 * existing aliases rather than chaining, and the two must not disagree.
 *
 * @param param the placeholder holding the surviving customer key, e.g. `"$1"`.
 */
export function customerKeysSql(param: string): string {
  return `(SELECT a.old_key FROM customer_aliases a WHERE a.new_key = ${param} UNION SELECT ${param})`;
}

/** Convenience: the full predicate for a column. */
export function customerKeyMatchSql(column: string, param: string): string {
  return `${column} IN ${customerKeysSql(param)}`;
}
