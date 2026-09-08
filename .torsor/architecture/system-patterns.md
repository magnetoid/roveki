---
type: system-patterns
status: active
tags: [architecture]
---

# System Patterns

> **2026-07 structural refactor (v0.5.79–111).** The god-modules were split into
> packages behind permanent one-line re-export shims (old import path unchanged),
> and `src/lib` was regrouped into a frozen kernel + feature folders. See
> "Module organization" below and ADR 0025. Table/file lists here are kept
> current with that layout.

## Architecture overview
- **Data layer** `src/db/`: `index.ts` exposes dual-mode `getClient()`/`getDb()`/`closeDb()` +
  `isHostedDb`; a unified `SqlClient.query(text, params) → {rows}` interface wraps both PGlite and
  neon-http. **`schema.ts` is a shim** re-exporting `src/db/schema/` — a package of 16 domain files
  (`_core` = shared helpers `money`/`days`/`ts` + `orgScope`/`projectScope` + the hub tables
  organizations/projects/users, then woo, analytics, crm, segments, automation, campaigns, messaging,
  omnisend, landing, calendar, billing, leads, calls, ops) + an `index.ts` barrel. `drizzle.config.ts`
  points at the barrel; a `drizzle-kit generate` empty-diff proved the split table-identical. ~78
  Drizzle tables across domains:
  - **Woo source/analytics:** `woo_orders`/`woo_order_items`/`woo_customers`/`woo_products`/
    `woo_categories`/`woo_product_categories`; `customer_metrics`, `customer_product_stats`,
    `product_affinity`, `product_replenishment`, `category_replenishment`, `cohort_retention`.
  - **CRM core:** `users`, `audit_log`, `customer_ownership`, `customer_profile`, `customer_contact`,
    `customer_enrichment`, `notes`, `tasks`, `customer_tags`, `deals`, `product_cost`,
    `customer_ai_summary`, `documents`, `complaints`, `customer_samples`, `customer_training`.
  - **Segments & automation:** `segments`, `segment_members`; `automations`,
    `automation_enrollments`, `automation_actions`.
  - **Marketing/comms:** `omnisend_contacts`, `omnisend_campaigns`, `push_log` (Omnisend push audit);
    `messages` (in/out across channels); `popups`, `tracking_events` (on-site); `push_subscriptions`.
  - **Ops:** `sync_runs`, `sync_state`, `settings`, `connection_status`.
- **Woo sync** `src/lib/woo/`: `client.ts` (raw read-only API), `sync.ts` (`runSync` full/incremental
  with `isSyncRunning` guard + a `sync_runs` row), `contacts.ts`. Orders store `raw: null`; specific
  columns are extracted.
- **Analytics engine** `src/lib/analytics/`: `recompute.ts` rebuilds the metric tables; `scoring.ts`
  (RFM, lifecycle, frequency band, reorder status, health), `config.ts`, `queries.ts`.
- **CRM domain** `src/lib/crm/` (~40 files after the B2 breakup): `customer-profile.ts` (central profile
  data layer), `dashboard.ts`, `engagement.ts`, `opportunities.ts`, `complaints.ts`, `samples.ts`,
  `action-history.ts`, `tracking.ts`, `auto-tasks.ts`, `deals.ts`, `tags.ts`, `ai-summary.ts`,
  `ai-enrich.ts`, `store-links.ts`, `constants.ts`, `companies.ts`, `orders.ts`, `merge.ts`, `dedup.ts`,
  `time-sql.ts`, `preferences.ts`, `audit-log.ts`. `deals.ts`/`contacts.ts` are drizzle; `companies.ts`
  and the dashboard/analytics rollups stay raw SQL (aggregation — ADR 0024). Lifted OUT into their own
  feature folders: `calls/`, `agent/` (copilot), `chat/`, `billing/`, `calendar/`, `compliance/`
  (gdpr, documents), `growth/` (winback, prospects, training), and inbox/inbound/notifications/templates
  merged into `messaging/`.
- **Segments** `src/lib/segments/`: criteria DSL (`types.ts`), `evaluate.ts` (criteria→SQL),
  `templates.ts` (prebuilt + product-affinity), `generate.ts` (AI natural-language→criteria),
  `service.ts`.
- **Automation engine** `src/lib/automation/`: `types.ts` (trigger/step unions) + `engine.ts` — a
  per-customer cursor interpreter (`runDueAutomations`/`advanceEnrollment`), approval-first with an
  auto-send toggle, per-step idempotency, consent re-checked at send time.
- **Omnisend** `src/lib/omnisend/`: `client.ts` (`omnisendFetch` — GET reads always allowed, writes
  gated by `isOmnisendWriteEnabled`), `enrich.ts` (contacts read), `campaigns.ts` (campaign-stat read),
  `pull.ts` (read-only orchestrator + `sync_runs` row), `push.ts` (gated tag/property/event write —
  never sends `channels`).
- **Messaging** `src/lib/messaging/`: `index.ts` (email via Resend, SMS/WhatsApp via Twilio, Telegram),
  `consent.ts` (`canContact` — "Do not contact" tag + Omnisend-unsubscribed, checked at send time).
- **Auth** `src/lib/auth/` (B3 move): `auth.ts` (cookie sign/verify), `users.ts` (scrypt, CRUD),
  `mfa.ts`/`totp.ts`, `password-reset.ts`, `turnstile.ts`. **Kernel (stays at root):** `session.ts`
  (`getCurrentUser`/`requireUser`/`requireRole`, `AuthError(status)`) and `roles.ts`
  (admin/manager/sales/support, `atLeastRole`, `ROLE_SETS` — ADR 0022); gate in `src/proxy.ts`.
- **UI** App Router pages under `src/app/`; the profile page `src/app/contacts/[key]/page.tsx`
  (server component) loads all data then composes 25 typed panels from
  `src/app/contacts/[key]/components/` (B4). Sidebars: `app-sidebar.tsx` (CRM / Analytics / System) and
  `admin-sidebar.tsx` (Super Admin). `app-shell.tsx` switches chrome by route.
- **Background** `/api/cron` (Vercel Cron) runs the pipeline (sync → recompute → segments → push) then
  digests → automations → Omnisend campaign-stat refresh, each step wrapped so one failure never sinks
  the tick. On-demand: `/api/sync`, `/api/recompute`, `/api/pipeline`, `/api/omnisend/sync` (read-only),
  all surfaced in **Settings → Data**.
- **External AI:** an MCP server `src/app/api/mcp/[transport]/route.ts` (streamable-HTTP, bearer-token
  gated) exposes read/act CRM tools to external AI clients.

## Module organization (post-2026-07 refactor — ADR 0025)
- **Dependency direction:** `app/ → lib/<feature> → kernel → db`. Cross-feature imports go through the
  target feature's public surface, not into its internals.
- **Frozen kernel at `src/lib` root** (shared primitives, no feature owns them — do not add feature
  files here): `session`, `audit`, `plugins`, `cache`, `redis`, `crypto`, `db-lock`, `config`, `brand`,
  `utils`, `format`, `html`, `normalize`, `validate`, `fnv`, `http`, `channels`, `roles`.
- **Feature folders under `src/lib/`:** `auth/`, `observability/` (error-log, fingerprint,
  background-error, server-info), `runtime/` (scheduler, edge-config, presence), plus the domain
  folders woo, analytics, crm, segments, automation, campaigns, messaging, omnisend, calls, agent, chat,
  billing, calendar, compliance, growth, leads, email, net, settings, changelog, backup, test.
- **God-modules are packages behind shims:** `db/schema.ts`, `lib/settings.ts`, `lib/changelog.ts` are
  one-line re-export shims over `schema/`, `settings/`, `changelog/` packages — the ~125/154/N importers
  never changed. New schema tables go in the right domain file; new releases append to
  `changelog/entries-0.5.ts`; **only `settings/core.ts` touches the settings row + cache** (the four
  atomic-merge invariants live there).

## Conventions
- API routes: `requireUser()`/`requireRole()` at top, `try/catch` mapping `AuthError` → its status,
  `audit({userId, action, entity, entityId, detail})` on every mutation/export.
  `export const dynamic = "force-dynamic"`; long jobs run in the background via `waitUntil` + a
  `sync_runs` row, with a polling status endpoint + banner (see `SyncStatus`/`OmnisendPullStatus`).
- Per-customer editable attributes follow the `owner-assign.tsx` + `/api/customers/[key]/...` pattern;
  client panels use `"use client"` + `useTransition` + `router.refresh()` + sonner.
- Optional integrations check a `*Configured()` helper and degrade gracefully when env is unset.
- Drizzle upserts use `onConflictDoUpdate` with `sql\`excluded.col\`` and COALESCE to preserve non-null.
- Money is **ex-VAT** (line-item totals); cadence uses the **median** with a **confidence (n)**.

## Patterns in use
- **Dual-mode DB** abstraction (one `SqlClient` over PGlite + Neon).
- **Background-job pattern:** in-memory running guard + durable `sync_runs` row (UI detects "running"
  from the row, not the in-memory flag, so it works across serverless instances) + a 3s-poll status
  banner; the heavy initial backfill runs locally via `scripts/` (`backfill*`).
- **Verify-before-commit:** `pnpm typecheck` + `pnpm lint` + `pnpm test` (+ `pnpm build` for routes) +
  a secret-scan before each commit. Migrations are **additive-only** on Neon.
- Tremor charts vendored, theme-aware, on the Tailwind palette + Recharts.
