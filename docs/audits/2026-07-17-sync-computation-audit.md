# Data-sync & computation audit — 2026-07-17

Six parallel read-only audits covering: Woo ingestion, analytics/computation algorithms, segments & audiences, external two-way syncs, background engines & counters, cache/derived-state coherence + backups. This document is the consolidated verdict and the improvement plan.

## Overall verdict

The core machinery is **fundamentally sound**: watermark discipline in the Woo sync, tie-safe PERCENT_RANK RFM, atomic claim patterns in both engines (no send-double-fire path found anywhere), DB-constraint-backed inbound dedup on every channel, fail-closed webhook auth, and a backup chain whose integrity/retention/restore-ordering logic is correct. The previously shipped fixes (BST lookback, gcal token persistence, inbound dedup index, STOP/START gating, Telegram dedup namespacing, segment fail-closed guards, settings mergeCredentials) **all hold**.

The remaining defects cluster into six themes:

1. **What the store takes back** — trashed orders and partial refunds never leave the aggregates (RFM/CLV/spend inflated; netProfit mixes inc-VAT refunds into ex-VAT profit).
2. **Non-transactional rebuild windows** (neon-http has no transactions) — segment materialize and the recompute wipe both expose empty state to concurrent readers; worst case is a mass Omnisend un-tag + automation re-fire, or a campaign frozen on an empty audience.
3. **Day-boundary chaos** — three different midnight conventions (server-local, UTC, London) coexist; cohort_month is UTC while every other cohort surface is London.
4. **Google Tasks/Calendar push fragility** — poison items and crash windows can kill a user's sync in both directions or multiply tasks.
5. **Transient-vs-poison conflation in webhooks** — payment webhooks answer 200 to DB blips, so the provider never retries and paid state is permanently lost.
6. **Writer-discipline dependencies** — raw-SQL writers (merge, dedup) skip `updated_at`, silently breaking incremental backups; `messages` has no `updated_at` at all, so every 6-hour incremental re-dumps 84 MB.

---

## Full findings register

Severity ordering within each subsystem. "Fix phase" refers to the plan below.

### Woo ingestion (`src/lib/woo/`, `src/lib/pipeline.ts`)

| # | Sev | Finding | Fix phase |
|---|-----|---------|-----------|
| W1 | HIGH | `runPipeline` recomputes + pushes to Omnisend even when the sync returned `status:"error"` — half-written orders (items deleted, not re-inserted) flow into metrics, segments, and Omnisend tags for up to 24 h. `pipeline.ts:29-49` | 1 |
| W2 | HIGH | Trashed/permanently-deleted Woo orders are never removed locally — counted in spend/RFM/cohorts forever. No delete path exists in `sync.ts`. | 2 |
| W3 | HIGH | Partial refunds never reduce total_spent/aov/clv — `refunded_total` is stored but never referenced in `recompute.ts`; `refundedAt` hardcoded null despite the data being in the Woo payload. | 2 |
| W4 | MED-HIGH | Incremental sync with a missing `sync_state` checkpoint falls back to a full-history pull from 2015 **ignoring `historyWindowStart()`** — platform-killed at 300 s, watermark never advances, identical unbounded pull repeats every tick (egress livelock). `sync.ts:591-595` | 4 |
| W5 | MED | Watermark advances only on complete pagination; an oversized delta (bulk store edit) that can't finish in budget re-pulls and dies forever with no error row. | 4 |
| W6 | MED | Sync (`woo-sync` lock) and recompute (`recompute` lock) can interleave — recompute can read orders mid delete/re-insert of line items. | 1 |
| W7 | CRITICAL-latent | Woo mirror PKs are global (`woo_orders.id` etc.), `sync_state.entity` global — hard blocker before any 2nd project (known, deprioritized; do NOT add a 2nd project). | deferred |
| W8-W12 | LOW | Exclusive month-window boundaries can drop a boundary order; page-shift skip; two email normalizers; missing `x-wp-totalpages` header truncates to 1 page; totalSynced double-counts. | 7 |

### Analytics & computation (`src/lib/analytics/`, `src/lib/crm/`)

| # | Sev | Finding | Fix phase |
|---|-----|---------|-----------|
| A1 | MED | `cohort_month` bucketed in UTC (`recompute.ts:118,300`) while deep-dive cohorts are London — same customer in different cohorts on two pages. | 3 |
| A2 | MED | Three window-boundary conventions: Pulse `parseDay` = **server-local** midnight (env-dependent!), deep-dive/orders = UTC midnight via `::date` promotion, in-window buckets = London. First/last London hour of every selected range is clipped or leaked; chart sums ≠ KPI totals. | 3 |
| A3 | MED | `netProfit` subtracts **inc-VAT** `refunded_total` from **ex-VAT** gross profit (`customer-profile.ts:371-385`) — every refund over-penalises ~20% and at 100% margin. | 2 |
| A4 | MED-LOW | Same as W3 from the aggregate side: partial refunds invisible to m_score/CLV/predicted_clv. | 2 |
| A5 | MED-LOW | Refunds attributed to order **creation** date; fully-refunded orders vanish retroactively from historical periods; no "refunds issued this period" view. | 2 |
| A6 | LOW-MED | Analytics-page pipeline funnel includes `converted`/`lost` stages; Deals analytics excludes them — two pages disagree on "pipeline". `insights.ts:52-67` | 7 |
| A7 | LOW | Contacts-list date filter: server-TZ parse + 1-second end-of-day hole. | 3 |
| A8 | LOW | `quintileSql` float boundary (`FLOOR(0.5999…×5)`) + N=1 base lands the only customer in "Lost". Add `+1e-9` epsilon. | 7 |
| A9-A12 | LOW | Win-back 2000-cap pool ordering; EU decimal-comma cost CSV ×100; misc TZ stragglers (companies 12-mo cutoff, monthlyRevenue partial first month); recompute wipe staleness (accepted design, see improvement I1). | 7 |

**Verified correct:** PERCENT_RANK RFM (tie-safe, bottom-anchored, tested); all Woo timestamps ingested as true UTC; LOCAL_TOMORROW_START DST-correct and consistently used; deal math; market-basket lift/confidence; division guards everywhere; anomaly MAD z-scores with dense week axis; money as numeric(14,4) with display-edge rounding.

### Segments & audiences (`src/lib/segments/`, `src/lib/omnisend/push.ts`)

| # | Sev | Finding | Fix phase |
|---|-----|---------|-----------|
| S1 | HIGH | `materializeSegment` delete-then-insert has a real zero-member window (no transactions) — a concurrent Omnisend push sees ∅ → **mass un-tag of the whole segment**, push-state wiped, next push re-adds everyone and **re-fires pushEvent for the entire audience** (duplicate Omnisend automation emails). `service.ts:50-55` | 1 |
| S2 | HIGH/MED | Live evaluation + campaign scheduling read through the recompute wipe window — badges vanish, near-zero counts cached 60 s, and worst: a campaign scheduled during recompute **freezes a near-empty audience permanently**. | 1 |
| S3 | MED | `not_in: []` compiles to `"true"` → matches the entire base — fail-open hole in the fail-closed guard. `evaluate.ts:67` | 1 |
| S4 | MED | One corrupt criteria row throws inside `combine()` → badges/counts 500 for ALL segments (single combined statement). Needs per-segment try/catch → `"false"`. | 1 |
| S5 | MED | Segment detail page (snapshot member table + stored count) contradicts the list page (live count); CSV export is snapshot; `/contacts?segmentId=` filter is snapshot while badges are live. | 7 |
| S6 | MED | Omnisend un-tag gaps: NULL-contactId leavers never untagged but state deleted; `deleteSegment` strands tags + orphans push state; `omnisendTag` rename strands the old tag on every contact. | 7 |
| S7 | LOW | `countMatchingMany` at 10k×30 ≈ 1-5 s per cache miss, shared across many pages; consider snapshot-if-fresh hybrid + bustCache("segments") from recompute/tag writes. | 7 |

**Verified correct:** `combine()` $n renumbering + injection surface; COMPLETE map covers all `SEGMENT_FIELDS`; `ne`/`not_in` NULL semantics; Omnisend push sends no `channels` anywhere; un-tag-on-exit exists; pipeline skips materialize on failed recompute.

### External syncs & webhooks

| # | Sev | Finding | Fix phase |
|---|-----|---------|-----------|
| E1 | HIGH | gtasks: one poison `insertTask` aborts that user's whole sync — pull never runs, both directions dead until the task is closed. `gtasks/sync.ts:86` | 4 |
| E2 | HIGH | gtasks: crash between remote insert and local id-save → next run inserts again AND pull resurrects the orphan as a new CRM task — one crash = 2 Google + 2 CRM tasks, compounding. | 4 |
| E3 | MED | gtasks: failed `deleteTask` still clears `googleTaskId` → cancelled task resurrects as a new open CRM task. | 4 |
| E4 | MED | Stripe + Super Payments webhooks answer **200 on transient DB errors** — provider never retries, invoice/payment-link stays unpaid forever. Conflates poison (200 correct) with transient (should 5xx). | 5 |
| E5 | MED | gcal: poison insert head-of-line blocks all subsequent CRM→Google pushes forever (`break` with no skip-list). | 4 |
| E6 | MED | gcal/gtasks: `patchEvent` failures swallowed by `backgroundOp` AND the watermark advances — CRM edits silently never reach Google until re-edited. | 4 |
| E7 | MED | IMAP: sequential mailboxes under an uncatchable 120 s timeout — the same later mailboxes starve every tick with no error stamped. | 4 |
| E8 | LOW | Outbound Twilio: status callback can race the message insert; crash between provider success and insert loses the record. Insert a `queued` row before the provider call. | 5 |
| E9-E14 | LOW | gcal >25-page initial sync never converges; Telegram media/captions silently dropped; Telegram STOP not a consent signal (by design, revisit); logout leaves web-push device subscribed; IMAP UID fallback ignores UIDVALIDITY; voice webhooks swallow transient errors. | 5/7 |

**Verified correct:** all six previously shipped sync fixes hold; watermark persist-before-advance with dedup absorbing duplicates; echo-loop protection; fail-closed webhook auth everywhere; status-callback monotonicity; Resend idempotency keys.

### Background engines & counters

| # | Sev | Finding | Fix phase |
|---|-----|---------|-----------|
| G1 | MED-HIGH | Fast-tick `runDueAutomations({enroll:"events"})` runs with **no budgetMs** after campaigns may have eaten 210 s of the 300 s budget — platform kill mid-send-step becomes a silently-missed send (fail-closed reaper), repeating every tick during a big broadcast. `api/cron/campaigns/route.ts:39` | 1 |
| G2 | MED | `recoverStaleActions` reaps on `created_at` — an approval claim on a days-old row is "stale" instantly; the 5-min cron can fail it mid-approve. Stamp a claim time (use `scheduled_for` or add `claimed_at`). | 7 |
| G3 | MED | `scheduleCampaign` first-go-live UPDATE is unguarded — a concurrent cancel can be overwritten and **the broadcast sends after a successful cancel**. Guard `WHERE status='draft'` + RETURNING. `store.ts:315-327` | 1 |
| G4 | MED-LOW | open/click/unsub counters can permanently under-count on crash (first-touch set, increment lost); fold them into `refreshCampaignCounters` → self-healing. | 7 |
| G5-G9 | LOW | A/B phase can wedge at 'testing' after finalize; automation unsubscribe check-then-act; digest has no idempotency watermark (re-run = duplicate emails); `releaseLock` unfenced; approval-path sends go out undecorated (no tracking/unsub headers). | 7 |

**Verified correct:** claimBatch single-statement atomic claim; dedupe keystones; **no send-double-fire path exists**; deadline revert; A/B release-before-decide; finalize/cancel guards; firstTouch can never over-count; db-lock fail-closed.

### Cache, derived state & backups

| # | Sev | Finding | Fix phase |
|---|-----|---------|-----------|
| C1 | MED | Contact merge orphans `conversation_states`/`conversation_reads` (refKey = customer_key) — merged conversation reappears open/unassigned/unread. `merge.ts:192-213` | 6 |
| C2 | MED | Merge + dedup raw-SQL UPDATEs don't bump `updated_at` → incremental backups **miss all re-keyed rows**; a restore reverts them to the dead loser key. No `$onUpdate` anywhere — watermarks depend on writer discipline. | 6 |
| C3 | MED | GDPR erasure doesn't survive a restore; Drive archives retain erased PII for the retention window. Document at minimum; erasure journal ideally. | 6 |
| C4 | LOW-MED | Auto-tasks assign to deactivated owners (no `users.active` guard on the ownership join) — VIP follow-ups invisible forever. | 6 |
| C5 | MED (cost) | `messages` has no `updated_at` → every 6-hour incremental re-dumps ~84 MB. Fix: column + backfill + **DB trigger** (covers raw-SQL writers too); registry auto-detects, zero backup-code changes. | 6 |
| C6-C10 | LOW | company:insights not busted by CRM writes; cache hit/miss shape divergence (Date vs ISO string); no projectId in cache keys (tenant-latent); sync busts cache only on success path; OFFSET-paged text-PK dumps can skip rows; keyless tables duplicate on repeat restore. | 6/7 |

**Verified correct:** no role/user cache leaks (all cached payloads viewer-independent, viewer-dependent paths deliberately uncached); backup chain/retention/restore-order/checksum logic; GDPR-stripped credentials on dump AND restore; zero `unstable_cache`/`revalidate` — force-dynamic everywhere.

---

## Improvement plan (phased, one push per phase)

Ship v0.5.52 (in-progress batch: canvas kind-mismatch, auto-tasks due_at, live segments — already built) first, then:

### Phase 1 — v0.5.53 "Audience & engine integrity" (highest blast radius)
The theme: concurrent readers must never see empty/half state, and engines must respect cancels and budgets.
1. **Diff-based materialize** (S1): replace delete-then-insert with two atomic statements — `DELETE … WHERE customer_key <> ALL($keys)` + `INSERT … ON CONFLICT DO NOTHING`. No empty window; also fixes addedAt churn. Test: concurrent read during materialize never sees zero.
2. **Recompute shield** (S2, W6): have `matchingKeys`/`countMatchingMany`/`matchingSegmentIds` + `scheduleCampaign` check the recompute/woo-sync `app_locks` and (a) fall back to snapshot for reads, (b) refuse campaign go-live with a retryable error. Alternative (bigger): staging-table + rename swap in recompute — defer to Phase 8 evaluation.
3. **Pipeline gate** (W1): skip recompute/materialize/push when sync returned error, mirroring the existing recompute-failure guard.
4. **`not_in: []` fails closed** (S3) + **per-segment fault isolation in `combine()`** (S4): try/catch per clause → `"false"` + error-log the segment id. Extend `fail-closed.test.ts`.
5. **Campaign cancel race** (G3): guard first-go-live with `WHERE status='draft'` RETURNING; 0 rows → 400.
6. **Fast-tick budget** (G1): pass `budgetMs: startedAt + 280_000 - Date.now()` to the events-mode automation run.

### Phase 2 — v0.5.54 "Refunds & VAT truth" (money correctness)
1. Populate `refundedAt` from the Woo refunds payload (data already fetched) (W3).
2. Deduct prorated ex-VAT `refunded_total` in `order_spend` → total_spent/aov/clv/m_score reflect partial refunds (W3/A4). Note: will re-tier some customers on next recompute → Omnisend re-tag wave; announce.
3. `netProfit`: deduct `refunded_total` pro-rated to ex-VAT via the order's own `total`/`total_tax` ratio; label "after refunds (approx.)" (A3).
4. Refund reporting by `refunded_at`, include `status='refunded'` orders in refund sums; add "refunds issued this period" to profitability (A5).
5. Trash reconciliation (W2): monthly-window `_fields=id&status=any` diff (GET-only, charter-safe) marking missing rows `deleted_remote`, excluded from paid statuses. Cheap, runs inside the daily cron.
6. EU decimal-comma guard in cost CSV (A10).

### Phase 3 — v0.5.55 "One clock" (timezone unification)
1. Shared `londonWindow(from, to)` helper (SQL + JS) producing Europe/London-midnight instants; adopt in Pulse `parseDay`, insights narrative, deep-dive `winArgs`, orders list, contacts filter (A2, A7).
2. `cohort_month` → `to_char(first_order_at AT TIME ZONE 'Europe/London', 'YYYY-MM')` in both recompute sites (A1). Note: one-time cohort relabeling for midnight-straddling customers.
3. Stragglers: companies 12-month cutoff, quintile epsilon (A8), funnel terminal-stage filter (A6).
4. Regression tests: BST-boundary order (00:30 London July 1) lands in the same day/cohort on every surface.

### Phase 4 — v0.5.56 "Google sync resilience"
1. gtasks per-item fault isolation: try/catch around `insertTask`, record first error, continue, always run pull + persist status (E1).
2. gtasks insert-crash reconciliation: persist an "insert pending" marker on the CRM row before calling Google; on next run reconcile before inserting (E2).
3. Only clear `googleTaskId` when delete actually succeeded (make the wrapper report success) (E3).
4. gcal poison-skip: `continue` on 4xx per event (keep `break` for 401/429/5xx); stamp per-event pushError (E5).
5. Hold watermark back when any `backgroundOp` patch failed, for both gcal and gtasks (E6).
6. IMAP wall-clock budget between mailboxes + rotate starting offset (E7).
7. Woo livelock guards (W4/W5): bound the no-checkpoint fallback with `historyWindowStart()`; add `budgetMs` to `runSync` with `orderby=modified` per-page checkpointing for the orders pass.

### Phase 5 — v0.5.57 "Webhook durability"
1. Stripe/Super: 5xx on transient (DB-ish) errors so the provider retries; 200 only on validation/shape failures; add a provider-event-id dedup table (also replay protection) (E4).
2. Outbound sends: insert a `queued` message row before the provider call, update with SID after — closes both the status-race and the crash-loses-record windows (E8).
3. Telegram: ingest captions + `[media]` placeholder like Twilio MMS (E10).
4. Voice recording/status webhooks: same transient-vs-poison split (E14).

### Phase 6 — v0.5.58 "Backup & lifecycle hardening"
1. `messages.updated_at` + backfill + `touch_updated_at()` DB trigger (C5) — first incremental after deploy re-dumps once, then ~84 MB/day of egress disappears.
2. Roll the same trigger onto all watermarked tables — kills the writer-discipline bug class (C2) at the root (per the fixing-bug-classes memory: enumerate from schema, not by hand).
3. Merge: move `conversation_states`/`conversation_reads` with the conflict-aware pattern used for tags (C1); bump `updated_at` in merge/dedup raw SQL as belt-and-braces.
4. Auto-tasks: `users.active` guard on the ownership join (C4).
5. GDPR×restore: admin-page warning sentence + an erasure-journal table re-applied as the final restore step (C3).
6. `app_locks` around `runBackup`; keyset pagination for text-PK dumps; checksum check in the local-restore CLI.

### Phase 7 — v0.5.59 "Coherence polish"
1. Segment detail page: show "N synced / M match now", live badge count, "as of HH:MM" label on the member table; live-evaluate the CSV export or label it (S5).
2. `/contacts?segmentId=` filter compiled from criteria (live) instead of the snapshot join (S5).
3. Omnisend hygiene: resolve NULL-contactId leavers by email before dropping state; un-tag on `deleteSegment`; handle `omnisendTag` rename via stored last-pushed tag (S6).
4. Engagement counters folded into `refreshCampaignCounters` (G4); `claimed_at` for `recoverStaleActions` (G2); digest idempotency watermark (G7); A/B phase stamp in finalize (G5); decorate approval-path sends with tracking/unsub headers (G9).
5. Cache polish: JSON-round-trip the miss path; bust `company:insights` from CRM writes; add "segments" to the recompute bust list; bust in `finally` on sync (C6-C9).
6. Woo LOWs: window overlap 1 s, email normalizer unification, totalpages-header fallback (W8-W11).

### Phase 8 — evaluate, don't build yet (decisions for you)
- **Read-time recency**: `recency_days`/`days_until_due`/`reorder_status` are pure functions of stored data + now() — computing them at read time (view/generated expressions) kills the 24 h staleness without incremental recompute. Cheap win, but touches many readers; needs a dedicated pass.
- **Per-contact recompute (Option C)**: feasible — every CTE except quintiles is per-customer-independent; delta path + global quintile UPDATE. This is what makes order-driven segments react in minutes instead of nightly.
- **Staging-swap recompute**: replaces the wipe window entirely (supersedes the Phase-1 lock-shield if built).
- **Event-driven segment refresh**: `materializeForKey(customerKey)` on tag/contact/order writes — converges snapshot and live, resolving S5 without page-side changes.
- **W7 multi-tenant PKs**: unchanged hard blocker; only relevant if a 2nd project is ever wanted.

## Known consequences to announce when shipping
- Phase 2's refund deduction and the earlier PERCENT_RANK change will both re-tier customers on the next recompute → a one-time Omnisend re-tag wave.
- Phase 3's cohort fix relabels midnight-straddling customers' cohort months once.
