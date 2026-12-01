# Online store switch: design

Date: 2026-12-01. Status: draft for approval.

## Why

Roveki is becoming a CRM for any small business, "similar to HubSpot": B2B,
B2C, and businesses that don't sell online at all. Each business gets its own
custom-hosted installation. It is **not** SaaS, so there's no signup and no
shared system, and the single-tenant rule in AGENTS.md stands.

Today Roveki assumes an online store. The home page is Store Pulse, Orders
and Analytics are always on, and contacts show spend and order counts
everywhere. On an installation for a business with no store (an agency, a
consultancy, a wholesaler that takes orders by phone), these are empty
screens and dead columns.

This is project 1 of 4. The others, each designed separately later, are:
2) company records; 3) contacts without an email; 4) per-business contact
types and fields, which also removes the leftover skincare wording.

## What it does

A new switch, **Online store** (plugin id `store`), in Super Admin →
Plugins. It's on by default, so the live installation (Irving Books) looks
exactly as it does today. When the admin sets up a business without a
store, they switch it off, and everything that exists only because of a
store leaves the app:

**Whole screens that go** (menu item hidden; the page shows the existing
"plugin is turned off" card; its API routes answer 403):

- Store Pulse (`/`). Instead of the off card, `/` sends people to My Day
  (`/dashboard`), which becomes the home page. That includes where people
  land after logging in.
- Orders: `/orders`, an order's page, and order drafts (`/orders/drafts`,
  `/api/orders/*`). Drafts exist only to become store orders.
- Analytics (`/analytics`, the store charts) and `/api/pulse/*`. Sales
  analytics (Deals) and Website (Tracking) stay; they belong to their own
  plugins.
- Settings → Product costs.

**Plugins that need the store become unavailable** while it's off:
Commerce analytics (Products and Cohorts), Win-back, Dynamic newsletters and
AI Insights. All four read orders, products or revenue. They behave as
switched off, and Super Admin → Plugins shows them as "Needs Online store"
with their switch disabled. Switching the store back on restores whatever
state each one had.

**Store details inside CRM screens go:**

- Contacts list: the spend, orders, average order, first-order and
  last-order columns and filters.
- A contact's page: the spend and order figures, health and reorder bits,
  and the order history.
- Companies: combined spend, plus spend on the member list.
- A deal's customer snapshot, and the inbox side panel: the spend and order
  figures.
- My Day: the reorder-due queue and any spend figures.
- Segment builder: order, spend, RFM and product fields can't be picked.
- Automation: the "reorder due" trigger can't be picked.
- Campaign designer: the Products and Books blocks are left out of the
  palette.
- Search and ⌘K: no order results and no store entries.
- Janus and MCP: the order and product tools are not offered.
- AI writing that reads a contact (contact summary, conversation copilot):
  the spend and order figures are left out of what it's given.
- Segments: the prebuilt store segment templates are not offered.
- Digest emails: the revenue and order parts are left out.
- Settings → Connectors: the WooCommerce, Medusa and WordPress-plugin
  connections are hidden.

**Money without a store.** Today the currency shown on every money figure
(deal values, pipeline totals, company and contact figures, campaigns,
My Day) is taken from the most common currency in the store's orders,
falling back to US dollars. Settings → Project preferences already has a
**Display currency** (default GBP), but money formatting ignores it on
purpose, because the orders' own currency is what the figures are in. A
business without a store would see every deal in dollars. The fix reuses
that existing setting; there's no new one:

- Store on and orders imported: the orders' currency, exactly as today.
  Irving Books is unchanged.
- Store off, or no orders yet: the Display currency.

Stripe invoices keep their own currency for now; that's out of scope.

**Nothing is deleted.** Switching off only hides things, and switching back
on brings every screen and figure back with the data intact.

## Decided by the user

- One custom-hosted installation per business. Not SaaS.
- A switch the admin flips, not automatic detection of whether a store is
  connected. Automatic was rejected for two reasons: a business with a
  not-yet-connected store would get no hint that store screens exist, and a
  broken connection would make Irving Books' menus vanish.
- Irving Books must be unchanged after deploy.
- This is first of the four projects.

## Calls I made (the user can overturn any)

- **A new plugin id `store`, not a reuse of `commerce`.** The settings
  keep only switches an admin actually flipped. If someone once turned off
  "Commerce analytics" on Irving Books to hide Products and Cohorts,
  reusing that id would remove Orders and Store Pulse there on deploy. A
  new id starts at its default (on) everywhere, and `commerce` keeps its
  saved state for Products and Cohorts, now as a plugin that needs `store`.
  Irving Books is unchanged whatever its saved settings are. Cost: two
  switches where one might do.
- **Currency is in scope, and reuses Project preferences → Display
  currency** (found while planning; the first draft proposed a new
  setting). Without it, the business this project serves sees its deals in
  the wrong currency. The orders' currency still wins whenever the store is
  on and has orders, so Irving Books is unchanged. Cost: a fresh install
  with no orders now shows pounds (the preference's default) instead of
  dollars until someone picks a currency.
- **A store dependency is a general plugin feature,** not three special
  cases: a plugin can declare that it requires another, and
  `isPluginEnabled` returns false while the required one is off. Future
  plugins (e.g. Stripe invoices for store orders) can use it.
- **Sync and the store webhook keep running if a store connection is
  configured,** even with the switch off. The switch controls what people
  see, not the data. A business with no store has no connection, so nothing
  runs. Switching off and on again must not leave a gap in the orders.
- **Rules that already use store data keep working.** An existing segment
  with a spend condition, or an automation with "reorder due", still
  evaluates on the data that's there. Only adding new store-based rules is
  hidden. Breaking a running automation because a menu switch changed would
  surprise people.
- **The existing per-role sales-data access stays as it is** (Super Admin →
  Roles, the "commerce-blind" roles). The store switch sits above it: off
  hides store things for everyone; on falls back to today's per-role rules.
- **My Day is not redesigned.** It just becomes the home page and loses its
  store parts. A pipeline-centred home page can come later if it's wanted.

## Constraints

- AGENTS.md says "Core (auth, customers, orders/analytics, inbox, tasks,
  segments) is never a plugin." The same line is in `.torsor/charter.md`.
  This change makes orders and store analytics a plugin, so both copies
  must be amended in the same change to read: core is auth, customers,
  inbox, tasks and segments; orders and store analytics belong to the
  Online store plugin, on by default.
- The plugin rules (ADR 0014): register in `src/lib/plugins.ts`, gate the
  nav item, pages and API routes with `isPluginEnabled`, and declare
  `surfaces` so `plugin-gate-manifest.test.ts` checks them.
- WooCommerce is GET-only, and Omnisend is pull-only by default. Nothing here
  writes to either.
- Login is always required. The route-auth matrix and manifest stay green.
- Settings are cached for 60 seconds, so pages follow a switch within a
  minute and API routes follow at once. This already applies to every
  plugin.
- Next 16 conventions. Use the `src/components/ui` controls.
- Version bump and "What's new" entry on push (ADR 0018).

## Approaches considered

- **A. A store switch (picked).** Builds on the plugin and per-role
  sales-data gating that already exist. One explicit admin decision per
  installation.
- **B. Automatic, from whether a store is connected.** Rejected, for the
  reasons under "Decided by the user".
- **C. A "business type" chosen at install** (shop / services / B2B) that
  presets plugins, home page, contact types and wording. Not now: it
  overlaps project 4 and needs this switch underneath it anyway. It can be
  added later as presets on top of A.

## How a reasonable person checks it

1. Deploy to Irving Books: nothing visible changes.
2. On a fresh installation, switch Online store off:
   - Login lands on My Day, and the menu has no Store Pulse, Orders,
     Products, Cohorts, Analytics or AI Insights.
   - Opening `/orders` directly shows the off card, and `/api/orders/...`
     answers 403.
   - Contacts show no spend or order columns, and the segment builder
     offers no order fields.
   - Commerce analytics, Win-back, Dynamic newsletters and AI Insights read
     "Needs Online store".
   - After setting Display currency to EUR, a deal shows its value in euros.
3. Switch it back on: everything is back, nothing is lost.

## Non-goals

- Company records, contacts without an email, contact types and wording
  (projects 2–4).
- A new home page design.
- Deleting or archiving store data.
- Any SaaS, signup or shared-system work.

## Left to the builder

- The exact sweep of store details inside CRM screens. The list above is
  what the recon found. The builder confirms it against the code and adds
  any surface it missed under the same rule: if it exists only because of a
  store, it goes while the store is off.
- How the store-off check is threaded through the existing commerce gating
  (`canSeeCommerce`, `requireCommerceUser`, the sidebar's `commerce` flag).
  Folding "store on" into those helpers is the expected route, with one
  catch: `/analytics/sales` and `/analytics/website` also use
  `requireCommerceUser` but stay while the store is off, so they need their
  own guard.
- The manifest test rejects `/` as a surface, and claiming `/analytics`
  would clash with the Deals and Tracking pages under it. How the test is
  adjusted to cover Store Pulse and the store analytics page is the
  builder's choice.
- The wording of "Needs Online store" and the plugin's new description.
- Test shape. At minimum: the dependency rule in `isPluginEnabled`, `/`
  sending people to My Day when off, store API routes answering 403 when
  off, and the manifest test covering the new surfaces.
