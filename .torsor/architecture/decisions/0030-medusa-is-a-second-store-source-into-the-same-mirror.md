---
type: decision
status: accepted
tags:
- adr
- connectors
- data-model
links:
- "[[0007-woocommerce-access-is-strictly-read-only]]"
- "[[0023-single-tenant-until-w7]]"
- "[[0025-structural-decomposition-kernel-feature-folders-shims]]"
created: '2026-09-14T00:00:00'
updated: '2026-09-14T00:00:00'
---

# ADR 0030 — Medusa is a second store source, into the same mirror

Roveki supported exactly one kind of store: WooCommerce. Medusa is the second.
The decision worth recording is not "add a client" — it is where the data lands.

## The decision

**Medusa writes the same store mirror WooCommerce writes.** Orders, customers,
products, categories and line items all land in `woo_*`, through an identity
map. It is not a parallel data model.

The alternative was `medusa_orders` beside `woo_orders`, with every query
learning to read both. Fifty-nine files touch `woo_orders` in raw SQL —
recompute, every analytics panel, segments, exports, GDPR erasure — so that
choice buys a second schema and pays for it in every query in the app, forever,
to support a configuration the charter forbids anyway: **one connected store**
(ADR 0023). Woo and Medusa are alternatives, not peers.

The consequence is that the whole CRM works on a Medusa store on day one, and
knows nothing about it. That is the point.

## The identity map

Medusa names everything with a ULID string (`order_01J8Z…`); the mirror is keyed
by integer. `medusa_id_map` allocates one stable integer per Medusa id, on first
sight, never reused.

**It is a table and not a hash of the string.** A 32-bit hash over a hundred
thousand orders collides with near-certainty — the birthday bound puts it past
even odds around 93,000 — and a collision here merges two customers' orders into
one, with no error raised anywhere, in the table every revenue figure is
computed from. The failure is silent, permanent and in the worst possible place.
A row per id costs a lookup and cannot collide.

Allocation is `ON CONFLICT DO NOTHING` against a unique `(kind, external_id)`,
then a read of whatever won, so two concurrent syncs cannot mint two integers
for one Medusa id.

## Read-only, the same as WooCommerce

The charter's non-negotiable applies unchanged: data flows IN, never back. The
client has no write path and no method parameter that could carry one — the
absence is structural, not a policy a caller could opt out of.

Medusa has no equivalent of the ADR-0026 command channel and is not getting one.

## What the mapping had to decide

Medusa and WooCommerce disagree about several things, and the mirror holds one
shape, so each disagreement is a decision:

- **Order status.** Medusa splits state across `status`, `payment_status` and
  `fulfillment_status`. The mirror holds one string. Cancelled wins over
  everything; then refunds; then fulfilment; then payment — because payment is
  what revenue keys off. The full triple stays in `raw`.
- **Money.** Medusa v2 serialises amounts in the currency's major unit, unlike
  v1's integer minor units. The mirror stores major units, so this is a
  formatting step. An absent amount stays null: a missing total and a zero total
  mean different things to every metric downstream.
- **Product price.** Medusa prices variants, not products, in many currencies.
  The mirror holds one price, so it takes the lowest in the store's own currency
  — the "from" price a catalogue shows — and keeps every variant in `raw`.
- **Lifetime totals.** Medusa carries no order count or lifetime spend on a
  customer the way WooCommerce does. Those columns are left **null** rather than
  guessed; the recompute derives both from the orders, which is authoritative
  for a Woo store too.

## Version

**Medusa v2 only.** v1 has different endpoints, different auth and integer minor
units for money. Supporting both would mean two clients, two mappers and two
test suites for a line that is being superseded. If a v1 store ever needs
connecting, that is a second connector, not a branch inside this one.
