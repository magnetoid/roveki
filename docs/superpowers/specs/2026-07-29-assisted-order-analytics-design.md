# CRM-assisted sales analytics — design (orders program, piece 3, v1)

**Date:** 2026-07-29
**Status:** approved (design), building
**Depends on:** piece 2 (order drafts + store-write channel, v0.5.178–184, shipped)
**Primary lens (chosen with the user):** assisted-vs-organic revenue + the draft funnel. Per-rep leaderboard and assisted-order margin are deferred follow-on slices.

## What & why

Now that staff can create real store orders from CRM drafts (piece 2), measure the CRM's contribution to sales: how much store revenue is **CRM-assisted** vs **organic**, and how the **draft funnel** converts (created → sent → paid), plus open pipeline value. Read-only analytics — no charter impact.

## Definition (the anchor)

- **Assisted order** = a paid `woo_orders` row that has a matching `order_drafts` row, joined on `order_drafts.wooOrderId = woo_orders.id` (1:1, already `order_drafts_woo_order_uniq`). The `_roveki_draft_id` order meta is NOT synced, so this CRM-side join is the authoritative signal.
- **Organic order** = a paid order with no matching draft.
- **Paid / revenue convention:** reuse the existing analytics convention — `status = ANY(config.paidStatuses)`, revenue = inc-VAT `woo_orders.total`, windowed by `date_created`, Europe/London day boundaries (mirrors `salesChannelMix`, `pulse.ts`). Numbers reconcile with Pulse/Sales.

## The view — new "CRM-assisted sales" section on the Sales analytics page (`src/app/analytics/sales`)

Date-range aware (existing page date controls). Two parts:

1. **Assisted vs organic split** (window): assisted revenue, organic revenue, assisted % of store revenue, and order counts. One SQL query: paid `woo_orders` in window `LEFT JOIN order_drafts d ON d.woo_order_id = o.id`, grouped by `d.id IS NOT NULL`.
2. **Draft funnel** (window cohort by `order_drafts.createdAt`): **created → sent → paid**, with conversion rates between stages.
   - created = drafts with `createdAt` in window.
   - sent = those with `wooOrderId` not null (a store order was created).
   - paid = those whose linked `woo_orders.status` is a paid status (**display-derived** — the order is the source of truth; draft status is NOT auto-advanced).
3. **Open pipeline** (current snapshot, labelled "now"): count + £ of drafts still open (`status IN ('draft','sent')` with no paid linked order), £ = sum over `order_draft_items` (quantity × unitAmount).

## Data layer — new `src/lib/analytics/assisted.ts`

Raw parametrized SQL via `getClient()` (the dominant analytics pattern), window-scoped like `pulse.ts`:
- `assistedSalesSplit(win)` → `{ assisted: {revenue, orders}, organic: {revenue, orders}, assistedPct, currency }`.
- `assistedFunnel(win)` → `{ created, sent, paid, sentRate, paidRate }`.
- `assistedPipeline()` → `{ openDrafts, pipelineValue }` (current snapshot).
Follow the London-window + paid-status config already used by `pulse.ts`/`config.ts`.

## Conversion = display-derived (decided)

"Paid" is computed by joining the draft's linked order's paid status — always accurate, **no new sync↔drafts coupling**. Optionally reflect it read-time on the drafts board (show "paid" when the linked order is paid). NOT auto-advancing `order_drafts.status` in v1 (rejected: couples the order-sync to drafts and can drift; trivial to add later if a live pipeline board is wanted).

## Edge cases

- **Guest / null-email paid orders:** still counted (assisted-ness is by the draft join, independent of email).
- **Refunds:** v1 reports gross paid revenue (`total`), consistent with `salesChannelMix`; net-of-refunds is a later refinement (there's an existing `refundedTotal` column to net later).
- **A draft linked to an order that isn't yet paid:** counts as sent, not paid (correct).
- **A draft linked to an order outside the window:** the funnel cohorts by draft.createdAt; the split cohorts by order.date_created — the two panels answer different questions and are labelled as such.
- **Multiple drafts → one order:** impossible (unique index).

## Testing

PGlite (`installTestDb`) seed: assisted paid orders (draft + linked paid woo_order), organic paid orders (no draft), a draft linked to an unpaid order, and open drafts with items. Assert: the assisted/organic split (revenue + counts + %), funnel counts + conversion rates, pipeline £, and London window inclusivity (from inclusive, to exclusive; a boundary order in/out).

## Out of scope (later slices)

Per-rep leaderboard (`order_drafts.createdBy`→`users`), assisted-order margin (`product_cost` join with the existing coverage caveat), net-of-refund revenue, and any auto-advance of draft status.
