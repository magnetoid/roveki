---
type: decision
status: accepted
tags:
- adr
- orders-2026-07
links:
- 0007-woocommerce-read-only.md
- 0021-omnisend-writes-only-through-push.md
rules:
- kind: forbid_pattern
  target: wp-json/roveki-crm/v1
  scope: src/app/*
  severity: error
  message: "Store commands go through src/lib/wp/actions (wpAction), never a raw POST from a route handler (ADR 0026)"
- kind: forbid_pattern
  target: wp-json/wc[/-]
  scope: src/lib/connectors/wordpress-plugin.ts
  severity: error
  message: "The generated plugin must never call the Woo REST API — store mutation is native wc_* only (ADR 0007/0026)"
---

# ADR 0026 — WooCommerce writes only via the explicit, audited action channel

**Amends ADR 0007** ("WooCommerce access is strictly read-only") — narrowly.

## Context

Piece 2 of the orders program lets staff assemble an order draft in the CRM and
turn it into a real, payable order. That requires, for the first time, *mutating*
the connected store — which ADR 0007 forbids outright. Rather than weaken the
read-only charter globally, we carve one contained, audited exception.

## Decision

- **Still read-only everywhere else.** All analytics/sync/enrichment is unchanged;
  `src/lib/woo/*` stays GET-only and keeps its ADR-0007 `forbid_pattern`. `wooGet`
  remains the only Woo REST client. The app holds **no Woo write credential**.
- **The one write path is the WP action channel** (`src/lib/wp/actions/`), which
  lives deliberately outside `src/lib/woo/`. The app never calls the Woo REST API
  to write. It POSTs an **HMAC-signed** command to the plugin's own REST route
  (`/wp-json/roveki-crm/v1/order`); the plugin performs the mutation **natively
  inside WordPress** (`wc_create_order`, native shipping/tax) and returns a
  customer pay-link. Only route handlers in `src/lib/wp/actions/` may address that
  URL — the structural rule above forbids a raw POST from anywhere under `src/app`.
- **Allow-list of one.** The only permitted action today is `create_order`, which
  creates a **pending** (unpaid) order. The buyer pays on the store; no payment is
  ever taken by the app.
- **Opt-in, off by default.** Even a fully-paired, capable plugin does not accept a
  write until an admin enables it (`isWpWriteEnabled`, mirroring
  `isOmnisendWriteEnabled`). Every command is rate-limited and **audited**
  (`wp.command.create_order`).
- **Fail-closed authentication.** The plugin's `permission_callback` recomputes the
  HMAC over the raw body with the paired secret and rejects when no secret is
  paired — the inverse of the outbound push (which may go unsigned before pairing).
  The publishable site key is identity, never authority: never sufficient alone for
  a write.

## Consequences

A forged or leaked command can at worst create a *pending* order for real
catalogue products — no revenue is fabricated (mirrors the ingest threat model,
ADR-0007's read side). The Woo-REST-write **fallback transport is deferred**; if a
plugin-less store ever needs it, it requires *new* write-scoped
`wooWriteConsumerKey/Secret` (today's `wooConsumer*` keys are provisioned
read-only) gated behind the same write toggle. The executable twin of this ADR is
the plugin characterization test (`wordpress-plugin.characterization.test.ts`):
signed route registered, fail-closed HMAC verify, native `wc_create_order` +
pay-link, secret from a WP option (never baked), and no Woo REST write literal.

### Deferred hardening (tracked, not yet built)

An adversarial review (2026-07-29) shaped the shipped safety model — atomic
draft claim (no double-create/orphan/dead-quote send), domain-separated write
signature (the public hourly track-token can no longer be replayed as a write
signature), leak-proof idempotency lookup (post-verify the `_roveki_draft_id`
meta), commerce role-gate (crm is barred), mixed-draft refusal, and no cartless
shipping rating.

**Follow-up hardening shipped (v0.5.183–184):**

- **Store-side write kill-switch — DONE (v0.5.183).** The plugin GETs
  `/api/connectors/wordpress/write-status` (site-key) before every create-order
  and refuses fail-closed unless the CRM says writes are on, so `isWpWriteEnabled`
  is a true live kill-switch even against a correctly-signed direct request.
- **TOFU pairing window — DONE (v0.5.183).** `provisionWordpressPushSecret` mints
  and hands out the secret only while an admin-opened ~10-minute window is open
  (`openWordpressPairingWindow` / `wordpressPairingUntil`; "Pair plugin" →
  `POST /api/connections/wp/pair`). Outside a window the secret is never released.
- **Replay guard — DONE (v0.5.184).** Signed commands carry a `_ts` send time; the
  plugin rejects a missing or >5-min-old command (defence-in-depth over the
  per-draft `_roveki_draft_id` dedup).
- **DB unique index — DONE (v0.5.184).** Partial unique index
  `order_drafts_woo_order_uniq` (migration 0090) guarantees one store order links
  to at most one draft, atop the atomic claim.

**Trust-chain hardening shipped (v0.5.186, plugin 1.10.0).** A second adversarial
sweep found the channel's remaining weak link was not the signature but the
*destination and readiness state*, both of which came from the health handshake —
a route authenticated only by the PUBLISHABLE site key the storefront embeds:

- **The write target is the admin-configured `wooStoreUrl`, never the reported
  `status.siteUrl`.** Previously a site-key holder could repoint it, receive the
  HMAC-signed create-order command (customer email, note, coupon, plus a signature
  valid at the real store for 5 minutes), replay it to create the genuine order,
  and answer with a phishing `pay_url` that staff would forward to the customer.
  `checkWpTransport` now returns the configured store URL, and `create-order`
  additionally drops a returned pay-link whose origin isn't the store's.
- **Only a SIGNED check-in counts.** The plugin signs its health body
  (`roveki:health:v1:` + body) and the route records `verifiedAt` /
  `verifiedPluginVersion` / `verifiedWooActive` only for a valid signature. The
  write gate reads exclusively those fields, so an unsigned poster can neither arm
  the channel (fake freshness/version) nor disarm it (claim `woo:false`). Unsigned
  pings still refresh the connector's liveness display.
- **The health route is rate-limited**, and a pairing window is now **consumed by
  the mint** (one-shot invitation, not a 10-minute race). The claiming site is
  recorded (`wordpressPairedFrom`) and shown in Connectors so an admin can verify
  the handshake came from their store — the one check TOFU cannot make itself.
- **Liveness is real.** The plugin re-checks in on its own 15-minute cron; nothing
  did before, so the (then 20-minute) freshness gate left the feature permanently
  "stale" unless a WP admin sat on the settings page. The write window is now 45
  minutes to tolerate WP-cron's imprecision.
- **Build, then transition.** The plugin creates every order as `pending`, builds
  it, and only then `update_status($status)`. Creating directly in a final status
  fired the transition hooks on an empty order: core marked it stock-reduced
  without decrementing anything, and generated the customer email with no
  recipient — so "Processing (already paid)" silently skipped both.
- **No silent short-shipping.** Every requested line must resolve to a live
  product or the whole command is refused (`unknown_product`); a deleted product
  used to be dropped, producing a pay-link cheaper than the quote.
- **Interrupted builds resume instead of duplicating.** `_roveki_draft_id` is
  stamped and saved immediately after creation and `_roveki_build_done` marks a
  finished build, so a fatal partway through leaves a findable, resumable order.
  App-side, a store **5xx is now `store_ambiguous`**: the draft stays claimed
  ('sending') and the operator is told to check the store, because a stuck draft is
  recoverable and a duplicate real order is not. Only an explicit 4xx rejection
  releases the claim.

**Still open (bounded, low priority):** a fully-separate admin-minted write secret
(distinct from the push/track secret), and a server-stored replay nonce (the ±5-min
`_ts` guard covers the realistic window).

**Still open (bounded, low priority):** a *fully separate* admin-minted write
secret (we chose the time-boxed pairing window over the out-of-band-code option),
and a server-stored nonce for exactly-once (vs. the current time-window) replay
protection.
