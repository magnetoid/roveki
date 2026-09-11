# Order creation + WP action channel — design (piece 2 of 3)

**Date:** 2026-07-28
**Status:** DRAFT — awaiting review (charter-amending; see ADR 0026 below)
**Depends on:** piece 1 (order enrichment, v0.5.177, shipped)
**Decisions already locked (with the user):**
- New `order_drafts` object (not extend Deals); optional link to a Deal.
- Payment = **customer pays via link**; the order is created **pending** and the
  buyer pays on the store.
- Write mechanism = **plugin creates a native pending order + pay-link** (the
  chosen charter fork), fronted by a general **WP action channel**: plugin-primary
  now, **Woo-REST-keys fallback later** (seam now, not built now).

## Why this is two sub-phases

**2a — CRM draft/quote builder (charter-safe, ships alone).** The `order_drafts`
object, the four entry points, and the product picker. No store writes; a draft
is useful on its own (assemble/quote/reorder inside the CRM). Zero charter impact.

**2b — WP action channel + create-order (charter-amending).** The signed
app→store command channel, the plugin's new create-order REST route, the
"Send payment link" action, and **ADR 0026**. This is the part that deliberately,
scopedly amends "WooCommerce is read-only."

Shipping 2a first de-risks: the whole CRM surface lands and is reviewable before
any store-mutating code exists.

---

## 2a — Data model & CRM builder

### Schema (new, additive — no migration off anything)

`order_drafts` (`src/db/schema/` — likely `crm.ts` or a new `orders.ts`):
- `id` (serial PK), `...projectScope()` (org/project, like every table)
- `customerKey text` (nullable, normalized email — same identity as deals/invoices)
- `companyName text` (nullable, by name)
- `dealId integer` (nullable — mirrors `invoices.dealId`)
- `status text NOT NULL DEFAULT 'draft'` — `draft | sent | paid | cancelled | expired`
- `currency text`, `note text` (internal), `customerNote text` (goes to the order)
- `wooOrderId integer` (nullable) — set once the pending order is created (the link)
- `payUrl text` (nullable), `sentAt ts`, `ownerId`, `createdBy`, timestamps

`order_draft_items`:
- `id` (serial PK), `draftId integer NOT NULL` (FK/index), `...projectScope()`
- `productId integer` (nullable → `woo_products.id`), `variationId integer` (nullable)
- `name text`, `sku text` — **denormalized snapshot** (Woo mirror is re-syncable)
- `quantity integer NOT NULL`, `unitAmount money()` (numeric(14,4))
- Mirrors the invoice `{description, quantity, unitAmount}` shape so a draft can
  later map to `invoices.lineItems` if needed.

### Entry points (all populate the same draft)

- **Reorder** — pre-fill items from a past Woo order (reuse the order-history
  components + a "reorder" server action that reads `wooOrderItems`).
- **Sales-assisted / manual** — build from scratch with the **product picker**
  (clone `src/components/campaigns/designer/product-picker.tsx` → search
  `woo_products`; the query is `searchCampaignProducts` in `lib/campaigns/products.ts`).
- **Convert deal** — new draft with `dealId` set; seed items from the deal's
  `productsInterest` free text (best-effort) for the rep to adjust.
- **Draft-only** — the default; a draft that never gets sent.

### CRM surface

- `/orders/drafts` list + `/orders/drafts/[id]` editor (line items, customer,
  discount/note), or a modal from the contact/deal pages. Reuse the line-item
  row editor UX from `new-deal-invoice-dialog.tsx`.
- API under `src/app/api/orders/drafts/` — **ADR 0020 route shape**
  (`parseBody` + `handleApiError` + role guard; `guardPlugin` if gated). Every
  mutation audited (`audit({action:"order_draft.*", ...})`).
- Margin (optional): join `product_cost.productId` for a per-line cost hint.

---

## 2b — WP action channel & create-order

### The action channel (`src/lib/wp/actions/` — NEW, outside `src/lib/woo/`)

Must live outside `src/lib/woo/` because the ADR-0007 torsor guard forbids write
HTTP-method literals under `src/lib/woo/*`.

```
wpAction(action, payload) → result
  ├─ transport: PLUGIN (preferred)  — signed POST to the store's plugin route
  └─ transport: WOO_REST (fallback) — DEFERRED (seam only this phase)
        └─ neither available → throw WpActionUnavailable → feature hides (graceful-off)
```

- **Signing (mirror the ingest route, inverted):** app is the signer.
  `sig = "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex")`
  with `secret = getWordpressPushSecret()`, header `X-Roveki-Signature`. POST to
  `${wordpressStatus.siteUrl}/wp-json/roveki-crm/v1/{action}`. If no secret →
  `WpActionUnavailable` (never send unsigned — this is a write).
- **Capability detection:** `getWordpressStatus()` gives `pluginVersion`,
  `wooActive`, and check-in freshness (healthy < ~20 min, per `connector-defs`).
  The plugin transport is available iff: plugin paired + `wooActive` + version
  ≥ the create-order-introducing version + a fresh check-in. **New tiny helper
  `semverGte(a,b)` needed** — none exists today (current gating is string/prose).
- **Rate limit + audit:** `rateLimit` on the sender; `audit({action:"wp.command.create_order", entity:"order_draft", entityId, detail, userId, ip})` — append-only, records every store mutation.
- **Opt-in master switch:** copy the `isOmnisendWriteEnabled`/`setOmnisendWriteEnabled`
  default-off pattern → `isWpWriteEnabled()` + a new credential field. Store
  writes are **off until an admin enables them**, even when the plugin supports it.

### The plugin route (generated PHP in `wordpress-plugin.ts`)

First-ever inbound signed route on the plugin:
`register_rest_route('roveki-crm/v1', '/order', { methods:'POST',
callback:'roveki_crm_create_order', permission_callback:'roveki_crm_verify_signature' })`.

- `permission_callback` = **fail-closed** HMAC verify: read raw body, recompute
  `hash_hmac('sha256', $raw, get_option('roveki_crm_push_secret'))`, `hash_equals`
  against `X-Roveki-Signature`; **reject when no secret is paired** (opposite of the
  outbound path, which degrades to unsigned). Secret from `get_option`, never a
  `define` (keeps the "never baked" characterization pin green).
- `roveki_crm_create_order`: `wc_create_order(['status'=>'pending', 'customer_id'=>…])`
  → `add_product(wc_get_product($id), $qty)` per line → `set_address($billing,'billing')`
  / `set_address($shipping,'shipping')` → **native shipping**: populate `WC()->cart`
  (or build packages) and run WC's own `calculate_shipping()` + `calculate_totals()`,
  add the resulting `WC_Order_Item_Shipping` → `$order->calculate_totals()` →
  `$order->update_meta_data('_roveki_draft_id', $draftId)` → `$order->save()`. Return
  `{ order_id, order_number, pay_url: $order->get_checkout_payment_url() }`.
- HPOS-safe (already declared); `wc_create_order`/`wc_get_order` are HPOS-native.
- **Idempotency:** primary guard is app-side — the draft stores `wooOrderId` after
  the first create, so "Send link" reuses it instead of re-calling. Belt-and-suspenders:
  the plugin checks for an existing order carrying the same `_roveki_draft_id` meta
  and returns it rather than creating a duplicate.

### The "Send payment link" flow

1. Draft → `wpAction('create_order', { items, customer, customerNote, draftId })`
2. Store creates the pending order (native shipping/tax), returns `{order_id, pay_url}`
3. App stores `order_drafts.wooOrderId = order_id`, `payUrl`, status → `sent`
4. Rep sends the `pay_url` to the customer (copy link / existing email/SMS send)
5. Customer pays on the store → WC finalizes → order syncs back via the existing
   push connector (already links by `wooOrderId`); draft status → `paid` (advanced
   when the ingest event upserts an order whose id matches a draft, or derived at
   display time from the linked order's status).

Shipping is entirely WooCommerce's — we never compute it in the app.

---

## ADR 0026 — WooCommerce writes are allowed only via explicit, audited actions

**Amends ADR 0007** ("WooCommerce access is strictly read-only") — narrowly.

- **Still read-only:** all analytics/sync/enrichment. `src/lib/woo/*` stays
  GET-only; its torsor `forbid_pattern` is unchanged. `wooGet` remains the only
  Woo REST client.
- **New, contained exception:** store *mutations* happen only through the
  `src/lib/wp/actions/` channel, only for an explicit allow-list of actions
  (initially just `create_order`), only when an admin has enabled WP writes
  (default off), always audited, and (plugin transport) executed **inside the
  store** via native WC — the app holds no Woo write credentials.
- **REST fallback caveat:** the Woo-REST-write transport (deferred) needs
  **new write-scoped credentials** — today's `wooConsumer*` keys are provisioned
  read-only by the setup guide and must not be assumed writable. A new
  `wooWriteConsumerKey/Secret` field + the write-enabled toggle gate it.
- **Charter doc + guard updates:** revise the ADR-0007 comment in
  `wordpress-plugin.characterization.test.ts` (the "never writes" intent) and add
  new pins for the signed create-order route; add the ADR 0026 file under
  `.torsor/architecture/decisions/`. The `src/lib/woo/*` forbid_pattern stays.

## Security summary

- App→store command is HMAC-signed over the raw body with the paired secret;
  plugin verifies fail-closed (rejects when unpaired). Publishable site key is
  identity, not authority — never sufficient alone for a write.
- Store writes are opt-in (admin toggle, default off), rate-limited, and audited.
- A forged/leaked command can at worst create a *pending* (unpaid) order for real
  catalogue products — no payment is taken by the app, and the buyer must complete
  checkout. No fake revenue can be injected (mirrors the ingest threat model).

## Testing

- **2a:** schema + draft CRUD (PGlite), product-picker search, entry-point seeders
  (reorder from `wooOrderItems`, deal→draft), draft→invoice line mapping. Role/audit.
- **2b:** plugin characterization pins (signed route registered; inbound
  `hash_hmac`/`hash_equals`; fail-closed-when-unpaired; `wc_create_order` +
  `get_checkout_payment_url`; secret from `get_option`, not `define`; HPOS intact).
  `wpAction` unit tests: signs correctly (GET-only mirror doesn't apply — this is a
  POST *outside* woo), capability gating (version/wooActive/freshness), throws
  `WpActionUnavailable` when unpaired/disabled, audits the mutation. Semver helper
  unit tests. `create_order` sender: idempotent reuse of `wooOrderId`.
- Regression: the ADR-0007 `src/lib/woo/*` GET-only guard + tests stay green
  (nothing under `src/lib/woo/` gains a write verb).

## Decisions (resolved with the user, 2026-07-28)

1. **Sub-phasing** — ✅ ship 2a (CRM draft/quote builder, charter-safe) first as its
   own release; 2b (store-write channel + ADR 0026) second.
2. **CRM surface** — ✅ dedicated `/orders/drafts` list + editor, launchable from the
   contact / deal / order pages.
3. **Discounts** — ✅ optional WooCommerce coupon code passed through to the order;
   no bespoke discount math in the CRM.
4. **REST fallback** — ✅ seam only this phase; the Woo-REST-write transport is built
   later when a plugin-less store needs it, requiring new write-scoped keys then.
5. **Charter** — ✅ user approved formalizing the read-only exception as ADR 0026 and
   the plugin self-update that adds the create-order route (2b).

## Out of scope

Piece 3 (deeper analytics on created orders / attribution of assisted orders),
product cost/margin beyond a display hint, and any store write beyond `create_order`.
