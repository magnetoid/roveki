# Customer 360 Brief — Gap-Closure — Design

**Date:** 2026-06-29
**Status:** Approved (design); pending spec review → implementation plan
**Source:** "Derma Direct — Customer 360 CRM Developer Brief" (25 sections)

## Problem & goal

A six-agent audit (2026-06-29) compared all 25 brief sections against the live code. **~90% is already built and wired** (clickable profile, full order history, product/profitability intelligence, unified timeline, live Twilio/Resend/Telegram/IMAP messaging + live-chat, notes/tasks/opportunities/health, tags→Omnisend segments, 9-stage pipeline, complaints panel, documents, RBAC+audit, quick-actions, salesperson dashboard, AI summary, reactivation/sample/training/duplicate/clinic features, GDPR). This spec closes the **remaining gaps**, scoped by the user to **all four gap buckets**.

**Goal:** finish the brief's profile, order, complaint, engagement and Omnisend-campaign surfaces without new vendors beyond what is already configured, in four independent shippable phases.

## Scope decisions (locked with the user)

1. **All four gap buckets** in scope (user: "all of it from the list").
2. **One spec, four phases** — each an additive migration + build + tests + **one commit per phase**; mirrors the earlier A/B/C gap-closure pattern. Phases are independently shippable.
3. **Bucket 4 is API-limited (accepted).** Omnisend's public API exposes **contacts** (status/tags/segments — already synced) and **account-level campaigns** (aggregate stats). It does **not** expose per-contact opens/clicks, last-link-clicked, email-revenue attribution, or per-contact automation enrollment. Therefore: build the campaign list + account stats, and derive **per-customer engagement from data we already own** (`tracking_events` + Omnisend subscribe status). True per-contact email engagement is a **documented future "Omnisend webhooks" follow-up**, not built here.

## Corrections to the audit (verified during grounding)

- **§9 task notifications are already built.** `src/lib/crm/notifications.ts` (`runDueDigests`) emails each owner their overdue + due-today task digest via Resend on cron (env-gated). The remaining gap is only an optional in-app badge.
- **Category data exists.** `woo_categories` + `woo_product_categories` (schema.ts:79–99) already map products→categories, so order-line category is a join, not a Woo re-sync. (Verify these tables are populated by the existing sync during Phase 1; if empty, category renders blank and a backfill note applies.)
- **`customer_profile.account_status_override` and `agreed_pricing` columns already exist** (schema.ts:476–477) — Phase 1 surfaces the former; agreed pricing is already wired.

## Standing constraints (apply to every phase)

WooCommerce strictly read-only (ADR 0007 — Phase 1 only **reads** the existing synced category tables). Omnisend pushes never alter consent (ADR 0008). `.env.local` points at **production Neon** — every migration must be additive and verified before `pnpm db:migrate`. Secret-scan before each commit. Commit messages end with the `Co-Authored-By: Claude Opus 4.8` line. Icons via `@/lib/icons/remix-shim` (verify FA glyph exists). base-ui Menu unreliable → plain-React dropdowns. Next.js 16 — read `node_modules/next/dist/docs/` before any new route/page. Commit per phase; push only when the user asks.

---

## Phase 1 — Profile & order completeness (internal)

| Item | Brief | Change |
|---|---|---|
| Account status | §3 | Badge on profile: `accountStatusOverride` if set, else computed lifecycle/health. Inline editor in `profile-attributes.tsx` (Auto · New · Active · VIP · Reactivated · At-Risk · Churned). `PATCH /api/customers/[key]/profile` + `audit("customer.status")`. |
| Shipping address | §3 | Address block from the **latest order's** `shipping` JSONB (fallback to `customer_contact`). Read-only display in the contact card. |
| Order-line category | §4 | Join `woo_order_items → woo_product_categories → woo_categories` in `customer-profile.ts` order query; add `category` to `ProfileOrderLine`; render under each item in `order-history.tsx`; add a **category filter** dropdown. |
| Shipping in profitability | §16 | Add `shipping_total` collected to the profit breakdown as "Shipping collected". True carrier cost has no source → not a cost line; labelled as collected only. |
| Document type | §18 | Add `type text` column to `documents`. Type selector on upload (certificate · training_eligibility · prescriber · clinic · distributor_agreement · nda · business_plan · registration · pricing_agreement · quote · other). Badge per row + type filter. |
| Suggested tags | §13 | Add "Local to Nottingham" and "London clinic" to `SUGGESTED_TAGS` in `src/lib/crm/constants.ts`. |
| Help-desk quick-action | §20 | Button in `quick-actions.tsx` linking to the customer's chat/inbox thread (`/chat?customer=` or the matching `chat_sessions` row). |

**Migration 1:** `ALTER TABLE documents ADD COLUMN type text;` (additive).

**Files:** `src/db/schema.ts`, `src/lib/crm/customer-profile.ts` (order query + ProfileOrderLine + shipping + profitability), `src/components/customers/order-history.tsx` (category column + filter), `src/components/customers/profile-attributes.tsx` (status editor), `src/app/customers/[key]/page.tsx` (status badge + shipping block), `src/app/api/customers/[key]/profile/route.ts`, `src/components/customers/quick-actions.tsx`, `src/app/api/customers/[key]/documents/route.ts` + documents UI, `src/lib/crm/constants.ts`.

## Phase 2 — Complaints & risk (internal)

| Item | Brief | Change |
|---|---|---|
| Typed complaints | §15, §4 | New `complaints` table: `id, customerKey, orderId?, category, severity, body, status, createdBy, createdAt`. Categories: refund · damaged_parcel · missing_item · late_delivery · product_issue · chargeback · support_ticket · other. New complaints panel (create/list) + `GET/POST /api/customers/[key]/complaints`. `orderId` satisfies §4 "complaint linked to order"; surfaced on the matching order row. |
| Repeated-complaint warning | §15 | Priority-rail / opportunities rule: "N complaints in last 6 months" → warning prompt with recommended action. |
| Task due/overdue badge | §9 | Email digest already exists (`notifications.ts`). Add a small due/overdue **count badge** in the app shell from existing task data (no new send path). |

The existing order-status-derived complaints panel (`complaints-panel.tsx`) stays as a read-only "issues from orders" view; the new `complaints` table is the **manually-logged, typed** record the brief asks for. Both can render in one panel (logged complaints first, order-derived issues below).

**Migration 2:** create `complaints` table + `index(customerKey)`, `index(category)`.

**Files:** `src/db/schema.ts`, `src/lib/crm/complaints.ts` (new), `src/app/api/customers/[key]/complaints/route.ts` (new), `src/components/customers/complaints-panel.tsx` (extend), `src/lib/crm/opportunities.ts` (warning rule), app-shell badge component.

## Phase 3 — Engagement & messaging depth (internal, from owned data)

| Item | Brief | Change |
|---|---|---|
| Health uses email status | §12 | Add an engagement adjustment to the health score from `omnisend_contacts.status` (unsubscribed penalty) + recency (`omnisendUpdatedAt`). Behaviour-preserving default when no Omnisend data. |
| Engagement score + channel flags | §7 | Pure function → band: highly / moderately / not engaging · unsubscribed · SMS-only · WhatsApp-only, from Omnisend status/channels + `tracking_events` recency. Shown on the Omnisend panel + summary. Unit-tested. |
| Abandoned-cart / browsed-no-order widget | §21 | Dashboard widget from `tracking_events`: customers with `add_to_cart`/`product_view` and **no** later `checkout` or order within the window. |
| Per-product suggested message | §17 | In the reorder-cadence section, a template-rendered suggested reorder line per product + copy/compose action (reuses `templates.ts` `renderTemplate`). |
| Product/reorder links in composer | §10 | Insert store product/reorder URLs into the composer + templates (store base URL from settings + product slug/id). |

**Migration 3:** none required (engagement is computed; optional cache column on `customer_metrics` only if perf needs it — default: compute on read).

**Files:** `src/lib/analytics/scoring.ts` (+ `scoring.test.ts`), `src/lib/crm/engagement.ts` (new, pure + tests), `src/lib/crm/dashboard.ts` + a dashboard widget, `src/app/customers/[key]/page.tsx` (cadence suggested message), `src/components/customers/omnisend-panel.tsx` (engagement band), composer + `templates.ts` (links).

## Phase 4 — Omnisend campaign intelligence (external, API-scoped)

| Item | Brief | Change |
|---|---|---|
| Campaign list + stats | §7 | New `omnisend_campaigns` table; `listCampaigns()` in `src/lib/omnisend/client.ts` (GET `/campaigns`) synced on cron; "recent campaigns" panel with account-level sent/open/click aggregates. |
| Best-effort contact engagement | §7 | Normalize engagement-ish `customProperties` already present on synced contacts into a typed field where available. |
| **Out of scope (API-blocked), documented** | §7, §21 | Per-contact opens/clicks/last-click, email-revenue attribution, per-contact Omnisend-automation status, and the "opened-email-but-didn't-order / clicked-a-campaign" dashboard widgets — **not exposed by the Omnisend public API**. The Phase-3 owned-data widgets stand in for them. True per-contact email engagement is a future **Omnisend-webhooks ingestion** (needs Omnisend dashboard config + an inbound webhook endpoint) — explicitly not built here. |

**Migration 4:** create `omnisend_campaigns` table (`id text pk, name, type, status, sendDate, sent, opened, clicked, revenue, syncedAt`).

**Files:** `src/db/schema.ts`, `src/lib/omnisend/client.ts` (`listCampaigns`), `src/lib/omnisend/campaigns.ts` (new sync), `src/app/api/cron/route.ts` (wire sync, error-isolated), a campaigns panel component.

---

## Rollout & verification

Per phase, in order: **edit schema → `pnpm db:generate` → review SQL is additive → `pnpm db:migrate` (Neon) → build feature → `npx tsc --noEmit` + `pnpm build` clean → tests green (+ new pure-function tests for engagement/health) → secret-scan → one commit.** Live verification is send-free: no real messages are sent during testing; Omnisend calls are GET-only (reads always allowed, writes stay gated).

## Risks

- **Category tables may be unpopulated** by the current sync → category renders blank. Phase 1 verifies and notes a backfill if needed. No crash (left join).
- **Shipping "cost"** is collected-shipping, not carrier cost (no source) — labelled accordingly to avoid implying true margin impact.
- **Bucket 4 expectation management:** the brief's richest Omnisend asks (per-contact opens/clicks/revenue) are genuinely unavailable via the API; the spec substitutes owned-data engagement and documents the webhooks path. This is the single most likely point of "but the brief said…" — called out explicitly.
- **Production Neon:** all four migrations are additive (one ADD COLUMN, three CREATE TABLE); verified before apply.

## Out of scope

- Google/Outlook calendar sync (OAuth), true payment links (payment provider), back-in-stock (stock sync) and inactive-since-price-change (price history) — not in the selected buckets.
- The UI-standardisation sweep (separate spec, `2026-06-29-ui-standardisation-design.md`).
- WooCommerce writes of any kind (ADR 0007).
