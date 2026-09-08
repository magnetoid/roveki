# Multi-tenant / multi-project foundation — implementation plan

> ## SUPERSEDED — 2026-08-01. This will not be built.
>
> The owner's decision is that the product is **single-tenant**: one organization, one project, one
> connected store, with multiple staff USERS under RBAC. This plan is kept only as the record of what
> was considered and why it was dropped — nothing below is a commitment, and nothing here should be
> resumed without that decision being reversed first.
>
> **What was actually built before it stopped:** Phase 1 only — the `org_id`/`project_id` columns
> (`projectScope()` in `src/db/schema/_core.ts`, spread into 73 tables), the `organizations`,
> `projects` and `org_members` tables, and the `users.is_platform_admin` flag. All of it is inert:
> every row is `'default'`, `org_members` and `is_platform_admin` are written but never read, and no
> query filters on scope.
>
> **The RLS backstop below was never built.** That is the load-bearing fact. The plan's own core
> principle was that isolation must be "impossible to forget", enforced by Postgres rather than by
> discipline — and the layer that would have enforced it does not exist. So the columns provide the
> *appearance* of tenancy with none of the safety: inserting a second organization or project would
> not partition anything, it would quietly merge two customers' data.
>
> **Therefore: do not insert a second org or project, and do not build on these columns.** Dropping
> them was considered and rejected as disproportionate — 146 columns across 73 tables plus every
> composite unique index that uses them as an upsert conflict target, migrated against a live
> 110k-order database, to remove values that never vary. If multi-tenancy is ever genuinely wanted,
> the work starts at RLS and a fresh design, not here.

Status: **superseded** (never greenlit) · Original decision: **ADR 0013** · Charter now declares single-tenant.

## Decisions (from scoping)
- **Isolation:** one Neon DB; `org_id` on org-scoped tables, `org_id` + `project_id` on store-scoped tables; **Postgres RLS** as the enforcement backstop.
- **Hierarchy:** `organization` (tenant) → `project` (one connected store + its data). Org-level data (users, org settings) is shared; store data is per-project.
- **Onboarding:** admin-provisioned. A **platform super-admin** creates orgs/projects and invites users. No public signup yet.
- **First delivery:** foundation + provisioning UI.

## The core challenge
Isolation must be *impossible to forget*. Two layers, defense-in-depth:
1. **Data layer scoping** — every request resolves a tenant context (`orgId`, `projectId`) from the session + selected project; the DB wrapper injects it.
2. **Postgres RLS** — policies keyed off `app.current_org` / `app.current_project` GUCs, set **per request via a transaction wrapper** (neon-http is stateless, so we can't rely on a long-lived connection — each scoped query runs inside a `BEGIN; SET LOCAL app.current_org = $1; … ; COMMIT`, or we set the GUC on the pooled connection per request).

A scoping bug is a cross-tenant leak, so RLS is the guarantee even if a query forgets its filter.

## Table taxonomy
- **Global (no tenant col):** `organizations`, `projects`, `users`, `org_members`, platform-level rows.
- **Org-scoped (`org_id`):** org settings, users/members, audit_log (org context), templates(?).
- **Project-scoped (`org_id` + `project_id`):** `woo_*`, `customer_*`, `customer_metrics`/`product_stats`/`affinity`/`replenishment`/`cohort_retention`, `segments`/`segment_members`, `automations`/`enrollments`/`actions`, `messages`, `tracking_events`/`popups`, `omnisend_*`, `sync_runs`/`sync_state`, `deals`, `notes`/`tasks`/`tags`, `documents`, etc. (≈40 tables).

## Phases (each independently shippable + reviewable)

### Phase 1 — Schema & data model (additive, no behavior change) ✅ SHIPPED (migration 0028)
Delivered as `0028_panoramic_wolverine.sql` — text ids, legacy tenant `'default'`, tenant columns `NOT NULL DEFAULT 'default'` + FK, in-migration idempotent backfill (default org+project, org_members from existing users, admins→platform-admin). `createUser` enrolls new users in the default org. Verified on throwaway PGlite (migrate+seed+asserts); tsc/tests/build green. See ADR 0013 "Phase 1 — shipped" for locked decisions + deferred PK-collision blocker. Original plan below.

- New tables: `organizations`, `projects`, `org_members` (user_id, org_id, role), and a `platform_admins` concept (or a global role on `users`).
- Add **nullable** `org_id` / `project_id` columns to all tenant tables (additive migration — safe on prod).
- **Backfill migration:** create a **default org + default project**; set every existing row's `org_id`/`project_id` to it; make columns `NOT NULL` after backfill; add FKs + composite indexes.
- No RLS yet, no query changes yet — the app still behaves single-tenant.
- *Deliverable:* migrations `0028+`, a backfill script, green build. **Zero user-visible change.**

### Phase 2 — Tenant context + query scoping
- Session/JWT carries `orgId` + `role`; a **selected project** in a cookie/session.
- `getClient()/getDb()` gain a scoped variant that requires `{orgId, projectId}` and injects them (filters + sets the RLS GUC). Centralize so callers can't forget.
- Thread context through `session.ts` (`getCurrentUser` → org/role/project), the sync/recompute/omnisend/automation entrypoints, and the analytics queries.
- **Project switcher** in the app shell header.
- *Deliverable:* the app works for the default org/project exactly as today, but every read/write is scoped.

### Phase 3 — RLS policies (the backstop)
- `ALTER TABLE … ENABLE ROW LEVEL SECURITY` + policies on every tenant table using the GUCs.
- Wrap scoped queries in the per-request `SET LOCAL` transaction.
- Tests: attempt cross-tenant reads/writes → must be denied.
- *Deliverable:* isolation guaranteed at the DB even if app code slips.

### Phase 4 — Provisioning UI (super-admin)
- Platform super-admin surface: create org, create projects under an org, invite/assign users + roles, view/switch context.
- Per-org user management; role model: platform-admin > org-admin > manager/sales/support (scoped to org).
- *Deliverable:* orgs/projects/users are managed in the UI — no SQL.

### Phase 5 — Per-project store config
- The single settings/credentials blob → **per-project** store creds (WooCommerce/Omnisend/channels) and **per-org** org config.
- Connections & Channels, Data (sync/window/Omnisend pull) become project-scoped; the cron iterates projects.
- *Deliverable:* each project connects its own store; syncs/automations run per project.

## Risks & mitigations
- **Cross-tenant leak** → RLS backstop + centralized scoping + explicit tests.
- **neon-http statelessness vs RLS GUCs** → per-request transaction wrapper; validate early in Phase 3 (spike it in Phase 2).
- **Cron fan-out cost** → iterate projects with per-project `sync_runs`; bound per tick.
- **Migration on 100k+ rows** → additive + backfill run via CLI (like `pnpm backfill`), not a serverless migration.
- **Blast radius** → phases 1–3 are invisible to users; ship + verify each before the next.

## Not in scope (explicitly deferred)
Self-serve signup, billing/plan limits, per-tenant custom domains, tenant data export/delete tooling.
