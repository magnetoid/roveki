# Order enrichment (lazy rich detail) — design

**Date:** 2026-07-28
**Status:** approved (brainstorm), implementing
**Scope:** Piece 1 of 3 in the "orders" program (this doc). Pieces 2–3 (WP action
channel + `order_drafts` + create-order flow) get their own specs later.

## Problem

The CRM order detail page (`src/app/orders/[id]/page.tsx`) shows only the lean,
synced columns: header, items (name/sku/qty/total), a totals card, and the
shipping address. A lot of high-value WooCommerce order data is never captured —
because the sync deliberately keeps orders lean (`processOrderBatch` stores
`raw: null`, "orders are high-volume; raw would bloat the DB", and fetches a
restricted `_fields` set). So the gap is real data we don't fetch, not hidden
data we can just surface.

## Decision

**Lazy enrichment.** Do NOT change the sync, the `wooOrders` schema, or storage.
The order LIST and analytics keep reading the lean synced columns. The order
DETAIL page additionally makes two live read-only calls to WooCommerce and renders
a rich view from them:

- `GET orders?include={id}` — the full order object (all fields)
- `GET orders/{id}/notes` — the order note history (for a timeline)

Both go through the existing read-only `wooGet` client (no write verbs — the
`src/lib/woo/` read-only charter guard stays satisfied). No migration, no storage
bloat, always fresh.

**Graceful-off (charter):** if WooCommerce isn't configured, or either live call
fails, the enriched sections are skipped and the page degrades to today's
DB-only view. A live-detail failure never breaks the page.

Persisting a couple of these fields (billing address, customer note) so they're
list-filterable is an explicit, deferred follow-up — only if a concrete need for
filtering/analytics appears.

## What the rich view adds (all from the two calls, all read-only)

- **Order timeline** — order notes (customer / staff / system) merged with
  lifecycle events (created → paid → completed → each refund), newest first.
- **Per-item detail** — variation attributes (size/shade/strength) and per-line
  price, extracted from `line_items[].meta_data` (human-readable `display_key` /
  `display_value`, HTML-stripped, internal `_`-prefixed keys filtered out).
- **Billing address** (newly shown) alongside the existing shipping address.
- **Customer note** — the buyer's checkout note, as a callout when present.
- **Refund breakdown** — per-refund amount + reason + date (today only a single
  `refundedTotal` is stored).
- **Fees & tax lines**, **payment method title + transaction id + paid date**.

## Components / data flow

- **`src/lib/woo/order-detail.ts`** (new, read-only):
  - types `WooOrderFull`, `WooOrderNote`
  - `normalizeOrderDetail(order, notes): OrderDetailView` — **pure**, unit-tested:
    builds `{ billing, shipping, customerNote, items[], fees[], taxLines[],
    refunds[], timeline[], paymentTitle, transactionId, datePaid }`
  - `fetchOrderDetail(id)` — the two `wooGet`s + `normalizeOrderDetail`
  - `fetchOrderDetailSafe(id)` — `isWooConfigured()` gate + try/catch → returns
    the view or `null` (never throws); logs failures via the observability logger
- **`src/app/orders/[id]/order-enriched.tsx`** (new, server component) — renders
  the enriched sections (timeline, billing/shipping, item variations, refunds,
  fees, payment). Presentational only.
- **`src/app/orders/[id]/page.tsx`** — after the existing DB load, also
  `const live = await fetchOrderDetailSafe(id)`; render base always, enriched
  sections when `live` is non-null.

## Error handling

- `fetchOrderDetailSafe` is the single failure boundary: not-configured → `null`;
  any `WooError` / network error → `null` + a `log.warn("orders", ...)`.
- The page renders identically to today when `live` is `null`.

## Testing

- `src/lib/woo/order-detail.test.ts`:
  - `normalizeOrderDetail` with a representative order + notes payload →
    asserts variation extraction (incl. `_`-key filtering + HTML strip), refund
    breakdown, timeline ordering/kinds, billing/shipping parse, fees/tax lines.
    (red-green: assert against a fixture the old page couldn't produce)
  - `fetchOrderDetailSafe` returns `null` when not configured and on a stubbed
    fetch failure (graceful-off), and every stubbed Woo call is a GET.

## Out of scope (this piece)

Persisted/filterable enrichment fields, product cost/margin, tracking numbers
(store-plugin dependent), and the entire create-order / WP-action-channel work.
