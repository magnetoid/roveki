# Data-Integrity & Sync-Reliability Register — Woo Push/Recompute Pipeline

Synthesized from 14 verified findings, deduped to 11 by file + root cause. No finding graded P1 (no verified corruption is unbounded/mass-scale), but two P2s meet the P1 harm classes (permanent lost customer data; GDPR breach) at single-record scope — they lead the register and the fix order.

**Dedup log:**
- Findings #1 + #11 → **D** (identical route.ts:120 leading-edge coalesce; #11 adds the sync-off permanent-undercount escalation).
- Findings #5 + #14 → **F** (identical root cause: `refreshCustomerMetric` reads/writes with no sync/recompute shield).
- Findings #3 + #4 → **I** (identical root cause: cached near-empty-base read missing the `isRecomputeRunning()` shield; two call sites).
- Findings #2 and #6 kept separate (same buyer→non-buyer trigger, but distinct root causes: the `paid_orders_count > 0` guard vs. the `source`-clobber + recompute DELETE) and cross-referenced.
- Findings #5/#14 (reader side) and #7 (writer side) kept separate as the two complementary halves of the line-item delete→reinsert race, cross-referenced.

---

## [P2] Manual/subscriber contact vanishes permanently after a paid order is later cancelled or refunded

**file:line** — `src/lib/analytics/recompute.ts:604` (DELETE) with `:223` (`source='woo'` clobber); baseMetricsSql re-insert `:614`

**Root cause** — Once a manual/subscriber contact buys, `source` is irreversibly overwritten to `'woo'`; the global recompute then `DELETE … WHERE source='woo'` and only re-inserts customers who *currently* hold a paid order, so a former buyer with zero live paid orders is deleted and never re-created.

**Failure scenario** — `jane@x.com` is a manual lead (notes/tasks/deals) or registered subscriber. She places order #500 (`completed`) → the push sets `customer_metrics.source='woo'`. #500 is later cancelled/refunded → `refreshCustomerMetric` no-ops (`paid_orders_count=0`), leaving `source='woo'`. The next recompute's DELETE removes her row; baseMetricsSql (paid-orders-only) does not re-insert her. She disappears from Contacts, search, and every segment; her notes/tasks/deals/tags survive in the DB keyed by `customer_key` but are orphaned and unreachable. Silent and permanent.

**Red-green testable** — Yes. Seed a `source='subscriber'` contact who once bought and now has `source='woo'` with no current paid order; run `runRecompute`; assert the `customer_metrics` row still exists (deleted today).

**Fix** — Preserve provenance so a contact reverts instead of being deleted. Preferred: stop clobbering `manual`/`subscriber` to `'woo'` — keep original `source` and use `paid_orders_count > 0` as the "is a customer" signal, so the recompute DELETE targets only true woo-origin non-buyers. Alternatives: `COALESCE` the existing non-woo `source` in `refreshCustomerMetric`/baseMetricsSql; or have the DELETE re-insert a stub for any deleted `customer_key` that still has satellite CRM data (contact/profile/notes/tasks/deals).

---

## [P2] SAR export (`gdprExport`) omits `woo_customers` PII the connector writes

**file:line** — `src/lib/compliance/gdpr.ts:162` (discloses `woo_orders`/`woo_order_items`, never `woo_customers`)

**Root cause** — `gdprExport` establishes that Woo-mirror PII is in SAR scope by disclosing `woo_orders`, but never selects `woo_customers`, whose `raw` column holds the registered customer's username plus billing/shipping address and phone — the only place the CRM stores that PII for a registered non-buyer.

**Failure scenario** — `customer.created` for Woo id=55 (`jane@example.com`, registered, no order) → `upsertCustomerById` writes a `woo_customers` row with `raw.billing.{address_1, city, postcode, phone}` and `username`. Jane files a subject access request; `gdprExport('jane@example.com')` returns `metrics={email,first_name,last_name}`, `orders=[]`, `orderItems=[]`, and no `woo_customers` field. Her postal address, phone, and username — demonstrably retained — are absent → GDPR §15 under-disclosure. The push connector makes such pure-subscriber rows routine (previously only a manual full customer sync created them).

**Red-green testable** — Yes. Insert a `woo_customers` row carrying `billing.phone`/address in `raw` with NO `woo_orders`; assert `gdprExport` surfaces that address/phone (absent today).

**Fix** — Add a `woo_customers` disclosure keyed on `email_normalized = $1`, mirroring the orders SELECT: `wooCustomer: q("SELECT id, email, first_name, last_name, username, date_created, raw FROM woo_customers WHERE email_normalized = $1")` (optionally project `raw` to billing/shipping only). Separately document the erasure policy for `woo_customers` as the header already does for `woo_orders`.

---

## [P2] Concurrent Omnisend pushes double-fire the segment automation event (TOCTOU, no lock)

**file:line** — `src/lib/omnisend/push.ts:303` (`fireEvent`), snapshot read `:230-234`, state write `:289-295`

**Root cause** — `pushSegment` takes no lock and reads `omnisend_push_state` once up front; a member absent from that snapshot is classified `toAdd` and `fireEvent` (non-idempotent `POST /events`, `retries:0`) fires — the per-member state write happens inside each run's own loop and cannot retract the member from a concurrent run's already-computed `toAdd` list, so two overlapping runs both fire.

**Failure scenario** — Segment S has `pushEnabled` + `pushEvent='vip_reactivation'`; customer M was just promoted into S. The 06:00 cron (`pushAllEnabled → pushSegment(S)`) begins its throttled 160 ms/member loop; 20 s later a manager clicks Push (`POST /api/segments/[id]/push → pushSegment(S)`). Both read `push_state` before either commits M's row, both put M in `toAdd`, both pass `canContact`, both `fireEvent(M.email,'vip_reactivation')` → Omnisend runs the automation twice → M gets two identical marketing emails. State converges via the PK, but the event already sent twice. Default segment templates preset `pushEvent` on high-churn recency segments (Lapsed/At-Risk → winback), so the newly-promoted-member case is common.

**Red-green testable** — Yes. Run two `pushSegment(sameId)` concurrently against a segment with `pushEvent` set and a member absent from `push_state`; assert `fireEvent` is called once (twice today).

**Fix** — Serialize with the cross-instance mutex: wrap `pushSegment`'s mutating body in `withDbLock(\`omnisend-push:${segmentId}\`, ttl, …)` (skip/return if busy). And/or make the event durable-once: insert the state row with `.onConflictDoNothing().returning()` and `fireEvent` only for the run that actually inserted the row (the winner).

---

## [P3] Order-push coalescing captures the FIRST (unsettled) state and drops the settling status change

**file:line** — `src/app/api/ingest/woo/event/route.ts:120` (leading-edge `coalesced()`, `:53-62`, `ID_COALESCE_MS=3000`)

**Root cause** — The plugin maps `woocommerce_new_order`, `_update_order` and `_order_status_changed` to one `order.updated` push per id (`wordpress-plugin.ts:147-150`); `coalesced()` is *leading-edge* — it processes the first event (typically `pending`), stamps the timestamp, and returns early for every same-id event within 3 s without re-pulling or refreshing the timestamp — so the CRM pulls the least-settled state and drops the trailing authoritative paid state, the exact opposite of the convergence the route comment assumes.

**Failure scenario** — On-site instant gateway: order #900 `woocommerce_new_order` fires at `pending` → push → CRM pulls at ~t+0.3 s, stores `status='pending'`; `refreshCustomerMetric` no-ops (`pending` ∉ paidStatuses). ~1.2 s later `payment_complete()` flips to `processing` → push → coalesced (1.2 s < 3 s) → dropped, no re-pull. #900 stays `pending`, so its revenue is invisible to `total_spent`/AOV/RFM/analytics and Customer-360. With Webhooks-on + Incremental-REST-sync-OFF (a supported config the settings UI frames as a droppable "safety net"), no cron ever re-pulls → **permanent revenue undercount** (one voter graded this config P2). With sync on, it self-heals only at the next ~15-min tick — contradicting the ~1 s "instant money" promise.

**Red-green testable** — Yes. Fire two `order.updated` events for the same id 1 s apart where only the second's Woo record is `processing`; assert stored `woo_orders.status` and the customer's `total_spent` reflect the settled/paid state (fails today).

**Fix** — Make `order.*` coalescing *trailing-edge*: reset the timer on each same-id hit and schedule one deferred `upsertOrderById(id)` after the window (settled state wins); or record "dirty" and flush one more pull after `ID_COALESCE_MS`; or simply drop coalescing for `order.*` (the single-row pull + idempotent upsert is cheap; the separate 2-min recompute debounce already prevents storms). Additionally, warn in plugin settings that disabling Incremental REST sync removes the only recovery for a lost/coalesced push.

---

## [P3] `reconcileDeletedOrders` window anchored on `date_created` (90 d) — orders trashed later than 90 d after creation are never reconciled

**file:line** — `src/lib/woo/sync.ts:615` (`gte(wooOrders.dateCreated, since)`, `since = now − 90 d`, `:589`)

**Root cause** — Reconcile is the sole path that removes vanished (trashed/deleted) orders from the paid set, but it only re-checks orders *created* in the last 90 d; a trashed order is absent from the REST `status=any` pull (so the incremental delta never sees it) and the full backfill only upserts, so any order whose `date_created` is older than 90 d is never a reconcile candidate regardless of when it was trashed.

**Failure scenario** — Order O created 2025-01-01, `completed`, £5,000, mirrored. On 2026-07-01 (18 months later) an admin trashes O (chargeback / GDPR erasure / fraud). O leaves the REST API; the incremental pull never returns it (trash excluded from `status=any`), so it keeps `status='completed'` locally. Reconcile runs with `since ≈ 2026-04-02`; O's `date_created` (2025-01-01) < `since`, so O is never a candidate and never marked `deleted_remote`. O's £5,000 stays permanently in `total_spent`, company rollups, RFM `m_score`, cohorts and every paid-status query — a silent, permanent overcount no sync path corrects.

**Red-green testable** — Yes. Seed a local `completed` order with `dateCreated=120 d` ago, make the remote id listing exclude it, assert reconcile marks it `deleted_remote` (marked=0 today).

**Fix** — Anchor the candidate set on when an order could have vanished, not on creation date: additionally include locally-mirrored paid orders by `date_modified`/`synced_at` recency; or run a periodic (e.g. weekly) id-only full reconcile — list all remote order ids and diff against all local non-`deleted_remote` rows (bounded, cheap), independent of the 90-day creation window.

---

## [P3] Website-analytics "Order revenue"/"Paid orders" over-count refunded & cancelled-after-payment orders at gross

**file:line** — `src/lib/crm/tracking.ts:246` (commerce query `:235-249`)

**Root cause** — The commerce query filters on `date_paid IS NOT NULL … AND coalesce(status,'') <> 'deleted_remote'` — the only revenue/order-count query in the app that keys off `date_paid` and excludes *only* `deleted_remote` instead of the paid-status set; WooCommerce keeps `date_paid` populated after refund/cancel, so `refunded`/`cancelled` orders pass and are summed at full gross.

**Failure scenario** — Last 30 d: O1 £500 `completed`; O2 £300 paid then fully refunded (`refunded`, `date_paid` set); O3 £200 paid then cancelled (`cancelled`, `date_paid` set). `getTrackingAnalytics(30).commerce` returns `revenue=£1000`, `paidOrders=3`. Store Pulse and every other surface (which filter `status IN ('completed','processing')`) report £500 / 1 for the same window. The `/analytics/website` StatCards silently disagree with the authoritative Pulse whenever the store holds any refunded/cancelled-after-payment order.

**Red-green testable** — Yes. Seed a `completed` and a `refunded` order both with in-window `date_paid`; assert `commerce.paidOrders===1` and `commerce.revenue===` completed total (2 and the sum today).

**Fix** — Filter by the paid-status set like every other money query: `where status = ANY($paidStatuses) and date_paid is not null and date_paid > now() - make_interval(days => $1::int)` (or anchor on `date_created` to fully match Pulse), dropping refunded/cancelled from both revenue and `paidOrders`.

---

## [P3] Cohort-retention revenue is gross-of-refunds while every other spend metric nets refunds

**file:line** — `src/lib/analytics/recompute.ts:418` (`cohortSql`, revenue `SUM(i.total)`); cf. netting reference baseMetricsSql `:110`

**Root cause** — `cohortSql` computes per-order cohort revenue as `COALESCE(SUM(i.total),0)` with no refund subtraction, while `baseMetricsSql` deliberately nets partial refunds via `GREATEST(COALESCE(SUM(i.total),0) − refund_exvat, 0)`; because cohort revenue aggregates whole orders (unlike product/category builders, which cannot attribute order-level refunds to line items), it can and should net but doesn't.

**Failure scenario** — Order in cohort 2026-06: `total=120`, `total_tax=20` (ex-VAT 100), `refunded_total=48`, one item `total=100`. baseMetricsSql stores the customer's `total_spent = 100 − 40 = £60`; `cohortSql` stores `cohort_retention.revenue = £100`. `listCohorts()` serves £100 on the "Revenue (ex-VAT)" panel — overstating by the full £40 refund and disagreeing with the £60 the same customer shows on Customer-360. Every cohort is inflated by its refunded volume.

**Red-green testable** — Yes. Seed the order above, run `runRecompute`, assert `cohort_retention.revenue === total_spent` for the cohort (£100 vs £60 today).

**Fix** — Mirror baseMetricsSql: add a `paid_orders` CTE selecting `id/date_created` plus `${REFUND_EXVAT_SQL} AS refund_exvat` from `woo_orders` (sole relation → unambiguous columns), then compute `GREATEST(COALESCE(SUM(i.total),0) − po.refund_exvat, 0)` in the `order_spend` CTE so cohort revenue becomes net-of-refund ex-VAT.

---

## [P3] `refreshCustomerMetric`'s `paid_orders_count > 0` guard leaves stale, over-stated revenue when a buyer's last paid order is cancelled/refunded

**file:line** — `src/lib/analytics/recompute.ts:239` (`AND b.paid_orders_count > 0`); trigger `route.ts:127`

**Root cause** — The instant path is asymmetric: the guard (meant to avoid demoting non-buyers) lets it reflect spend *increases* but not a drop to zero — when a demotion empties the paid-orders CTE, `base.paid_orders_count=0`, the UPDATE matches 0 rows, and the existing row keeps its pre-demotion spend/AOV/counts. (Related to the P2 `source`-clobber deletion above, but a distinct root cause and a self-healing consequence.)

**Failure scenario** — `bob@x.com` has one paid order #700 (£500) → `total_spent=500, aov=500, paid_orders_count=1`. #700 is fully refunded/cancelled → push → `refreshCustomerMetric('bob')`: paid CTE empty, guard false, 0 rows updated. Customer-360 keeps serving £500/£500 until a global recompute removes the row. `scheduleRecompute` usually reconciles within seconds, but if a recompute ran < `RECOMPUTE_DEBOUNCE_MS` (2 min) ago and no further order events arrive, the stale spend persists until the next scheduled cron pipeline (up to ~24 h).

**Red-green testable** — Yes. Seed a customer with one paid order + a `customer_metrics` row, flip that order to `cancelled`, push an `order.*` event, assert `total_spent`/`aov` are corrected (stale today).

**Fix** — Detect the paid→unpaid demotion in the instant path (when `refreshCustomerMetric` touches 0 rows for a customer that still has a `source='woo'` row) and force a non-debounced/priority recompute (or zero/delete the row) rather than relying on the debounced `scheduleRecompute`; equivalently, bypass the 2-min debounce for paid→unpaid transitions.

---

## [P3] `refreshCustomerMetric` runs unshielded — no `isWooSyncRunning()`/`isRecomputeRunning()` guard

**file:line** — `src/lib/analytics/recompute.ts:254` (function); unconditional caller `src/app/api/ingest/woo/event/route.ts:127`

**Root cause** — `refreshCustomerMetric` is the only writer to `customer_metrics` that skips the two shields the rest of the pipeline enforces (`runRecompute` gates on `isWooSyncRunning()` at `recompute.ts:576`; segment/company/campaign readers gate on `isRecomputeRunning()`), so an awaited per-order webhook interleaves with the global recompute's stages and with Woo sync's non-transactional line-item delete+reinsert, writing a self-inconsistent row that heals only on the next recompute.

**Failure scenario** — (a) *clv vs total_spent divergence*: a recompute is mid-`labelPass` (which SELECTed a snapshot, then chunk-UPDATEs `clv` from it). A webhook fires `refreshCustomerMetric(C)`, setting `total_spent=600, clv=600`; `labelPass`'s chunk then writes `clv` back to the pre-order 500 but never touches `total_spent` → stored row `total_spent=600, clv=500`, served on Customer-360 and pushed to Omnisend (`roveki_total_spent_ex_vat` vs `roveki_clv_ex_vat` disagree). (b) *understatement during a full sync*: while a 30–90 min full sync is mid-batch on one of C's other orders (items deleted, not yet reinserted), `refreshCustomerMetric(C)` sums that order as £0 and writes an understated `total_spent`. Both persist until the next recompute. (See also the P3 push-write-side finding below — the complementary half of the same line-item race.)

**Red-green testable** — Yes (via guard assertion). After the fix, assert `refreshCustomerMetric` no-ops when `isWooSyncRunning()`/`isRecomputeRunning()` is true (writes today); the timing race itself is deterministic only with controlled interleaving.

**Fix** — Give the instant path the same shield: in `refreshCustomerMetric` return early (`return { updated: 0 }`) when `isWooSyncRunning()` or `isRecomputeRunning()` is true, so the coalesced global recompute is the sole writer during those windows — it reconciles the row afterward. (Skipping is safe: the refresh is only a latency optimization over the recompute, the exact tradeoff `recompute.ts:576` already makes.)

---

## [P3] Webhook push path (`upsertOrderById → processOrderBatch`) rewrites line items without `WOO_SYNC_LOCK`

**file:line** — `src/lib/woo/sync.ts:477` (push-path `processOrderBatch`); non-atomic delete `:427` then insert `:441-446`; lock acquired only in `runSync` `:717`

**Root cause** — On neon-http, `processOrderBatch` replaces line items via a separate `DELETE` then `INSERT` (each its own autocommit), leaving a real zero-item window; recompute/refresh readers gate on `isWooSyncRunning()` to avoid that gap, but the lock is taken only inside `runSync` — the signed-push path takes no lock, so during a push `isWooSyncRunning()` is false and the read-consistency contract does not cover pushes.

**Failure scenario** — Two order events arrive close together (two invocations). Event-1 finishes `upsertOrderById(O1)` and its `scheduleRecompute()` starts background recompute R. Event-2 is inside `processOrderBatch(O2)`'s zero-item gap. R checks `isWooSyncRunning()` → false → proceeds; baseMetricsSql sums O2's items as £0 → stores customer B's `total_spent`/AOV/`m_score`/CLV missing O2's revenue, and re-materializes segments off that transient state (a VIP can drop out of a segment). Self-heals on the next clean recompute (≤ ~2 min).

**Red-green testable** — Yes. Assert `isWooSyncRunning()` is true during `upsertOrderById` after the fix (false today); or that a recompute reading an order left in the deleted-items state understates that customer's `total_spent`.

**Fix** — Make the push participate in the same lock readers gate on: wrap the push's `processOrderBatch` in `withDbLock(WOO_SYNC_LOCK, WOO_SYNC_LOCK_TTL_SECONDS, …)` (skip the push if a full sync holds it — that sync/next incremental captures the order anyway; upsert is idempotent). Alternatively, replace delete-then-insert with a single atomic upsert-plus-prune per order so there is no zero-item window. (Pairs with the `refreshCustomerMetric` shield above.)

---

## [P3] Two cached analytics reads lack the `isRecomputeRunning()` shield (incomplete fix of audit #27)

**file:line** — `src/lib/analytics/pulse.ts:317` (`riskHealth`) and `src/lib/analytics/queries.ts:296` (`spendPercentiles`)

**Root cause** — Both wrap a `customer_metrics` aggregate in `cached(...)` with no `isRecomputeRunning()` guard (neither file imports it), so a read during the recompute's non-transactional `DELETE`→`INSERT` window (`recompute.ts:603-614`) counts over the near-empty base and caches ~0. Audit #27 named `getCompanyInsights` **and** `riskHealth`, but only `getCompanyInsights` (`companies.ts:221`) got the shield; `spendPercentiles` was never named.

**Failure scenario** — During a recompute (right after the woo rows are DELETEd): (a) a staff member loads Overview → `riskHealth()` cache-miss → counts 0 overdue reorders / 0 at-risk VIPs over the half-rebuilt table → dashboard renders "due to reorder = 0 / at-risk VIP = 0" and caches it under `pulse:risk` for 60 s. (b) the AI agent's `spend_distribution` tool → `spendPercentiles()` → `{p50:0,p80:0,p90:0}` → presents £0/£0/£0 spend bands, cached under `analytics:spendPercentiles` for 300 s. In both, if the cache write lands after the recompute's `finally` `bustCache` SCAN completes, the zeros are pinned for the full TTL.

**Red-green testable** — Yes. With a recompute mid-flight (`isRecomputeRunning()` true) and a cold cache, assert `riskHealth()`/`spendPercentiles()` compute through and do not cache zeros.

**Fix** — Mirror `getCompanyInsights`: import `isRecomputeRunning` from `@/lib/analytics/recompute` in each file and add, before the `cached()` call, `if (await isRecomputeRunning()) return <fn>Uncached(...)` in both `riskHealth()` and `spendPercentiles()`.

---

## Recommended fix order

**Ship first — irreversible or legally exposed (P2):**

1. **Manual/subscriber contact vanishes permanently** (`recompute.ts:604`). Only permanent, silent *customer-data loss* in the set — a contact and its CRM work become unreachable with no self-heal. Ship first because nothing else recovers it; verify with the seed→recompute→row-survives test before deploy.
2. **SAR export omits `woo_customers`** (`gdpr.ts:162`). A live GDPR §15 breach over a now-routine population, and the cheapest high-value fix (one added SELECT). Ship alongside #1 — low risk, regulatory exposure.
3. **Omnisend double-fire** (`push.ts:303`). The only P2 that reaches a customer externally (duplicate marketing sends). Fix is a mutex + `onConflictDoNothing().returning()` gate — moderate, self-contained.

**Ship next — cheap correctness/consistency, low blast radius (P3):**

4. **Cache shields** (`pulse.ts:317`, `queries.ts:296`). Two one-line shields completing audit #27; near-zero risk, removes wrong dashboard/AI numbers during every recompute.
5. **Website-analytics over-count** (`tracking.ts:246`) and **cohort revenue gross-of-refunds** (`recompute.ts:418`). Small, well-scoped SQL changes that stop two user-facing money figures from disagreeing with the authoritative net-of-refund basis. Persistent (not self-healing) wrong values, so worth landing before the race fixes.
6. **`reconcileDeletedOrders` 90-day window** (`sync.ts:615`). Permanent revenue *overcount* with no self-heal path — rank it above the transient races despite being P3. Ship the id-only periodic full reconcile.

**Ship as a batch — the "instant money" reliability set:**

7. **Order-push coalesce → trailing-edge** (`route.ts:120`, merged #1+#11). Restores the headline feature and closes the permanent-undercount case in the supported Webhooks-on/sync-off config (the one P3 with a credible P2 escalation). Add the plugin-settings warning in the same change.
8. **`refreshCustomerMetric` shield** (`recompute.ts:254`, merged #5+#14) **+ push-path `WOO_SYNC_LOCK`** (`sync.ts:477`). Land these two together — they are the reader and writer halves of the same line-item delete→reinsert race; fixing only one leaves the window open from the other side. Order them writer-lock first, then reader-shield, and re-test that a mid-batch read no longer understates spend.
9. **`paid_orders_count > 0` demotion asymmetry** (`recompute.ts:239`). Ship with, or right after, finding #1 (P2) — same buyer→non-buyer lifecycle; forcing a non-debounced recompute on paid→unpaid transitions closes the last self-healing-but-slow gap and complements the provenance fix.

**Rationale for the ordering:** permanence and irreversibility outrank transience (a self-healing ≤2-min race is less urgent than a silently-deleted contact or a never-corrected overcount, even at equal nominal severity); cheap one-line shields ship early because they carry almost no regression risk; and the two line-item-race findings are deliberately batched so neither is deployed as a false "fixed" while the complementary half still exposes the window.