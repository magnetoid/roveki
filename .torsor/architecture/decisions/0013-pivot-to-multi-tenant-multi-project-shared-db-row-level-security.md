---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-07-02T01:44:32'
updated: '2026-07-02T01:44:32'
rules: []
---

# ADR 0013: Pivot to multi-tenant, multi-project (shared DB + Row-Level Security)

## Context
The app began as an internal single-organization CRM — "internal single-organization, multi-user — NOT multi-tenant / not resold" was a charter non-negotiable, and single-tenancy is baked into auth/session, a single shared settings/credentials blob, and every query. The owner has now decided to make it multi-tenant + multi-project + multi-user to serve multiple organizations and multiple stores from one deployment. Scoping decided with the owner: (1) isolation = shared DB + tenant_id + Postgres RLS; (2) hierarchy = organization (tenant) → projects, where org-level data (users, org settings) is shared and each project is one connected store with its own store data; (3) admin-provisioned — a platform super-admin creates orgs/projects and invites users, no public self-serve signup yet; (4) first delivery = foundation + provisioning UI.

## Decision
Adopt a single Neon database with org_id on org-scoped tables and org_id+project_id on store-scoped tables (woo_*, customer_*, analytics, segments, automations, messages, tracking, omnisend_*, etc.). Enforce isolation with Postgres Row-Level Security keyed off a per-request tenant context (app.current_org / app.current_project GUCs), with the data layer also injecting the scope so isolation holds even where RLS can't (neon-http is stateless — set the GUC via a per-request transaction wrapper). Introduce organizations, projects, and membership (users belong to an org with a role; project access within the org). The single settings/credentials blob becomes per-project (store creds) / per-org (org config). A platform super-admin role sits above org admins and provisions orgs/projects + invites users. Existing single-tenant data migrates into a default org + default project. Reverse the charter's single-tenant non-negotiable accordingly. Delivered in phases: schema+migration → tenant-scoped auth/session + project switcher + query scoping → RLS policies (defense-in-depth) → provisioning UI → per-project store config.

## Consequences
Reverses a core charter principle (charter to be updated). Every query must be tenant-scoped; a scoping mistake is a cross-tenant data leak, so RLS is added as defense-in-depth and the data layer centralizes scope injection. neon-http statelessness means the tenant GUC must be set per transaction/request. Large multi-phase migration touching ~all tables; per-project store credentials replace the single blob (Connections/Data/Omnisend become project-scoped). Enables serving multiple orgs/stores from one deployment; opens the door to (future, out of scope now) self-serve signup + billing.

## Phase 1 — shipped (schema & data model, additive, zero behaviour change)
Migration **0028** (`0028_panoramic_wolverine.sql`) + `src/db/schema.ts`. Verified end-to-end on a throwaway PGlite (migrate → seed → asserted every seeded row scoped to `default`, zero NULLs); `tsc`, tests, and `pnpm build` green.

Concrete decisions locked in Phase 1:
- **IDs are `text`, app-supplied** (not serial/native uuid). The legacy tenant is the literal id `'default'` for both the org and the project — readable, hardcodable in column defaults, and non-colliding with future `crypto.randomUUID()` ids.
- **Tenant columns are `NOT NULL DEFAULT 'default'` + FK.** The DEFAULT is what makes Phase 1 zero-behaviour-change: existing single-tenant inserts omit `org_id`/`project_id` and Postgres fills `'default'`. Phase 2 threads explicit scope and then **drops these defaults** so a forgotten scope becomes an error, not a silent mis-attribution.
- **Taxonomy:** global (no tenant col) = `users`, `organizations`, `projects`, `org_members`, `settings`, `connection_status`; org-scoped (`org_id`) = `audit_log`, `message_templates`; project-scoped (`org_id`+`project_id`) = the ~43 data/analytics/ops tables.
- **New tables:** `organizations`, `projects` (FK→org, unique (org,slug)), `org_members` (PK (user_id, org_id), role). `users.is_platform_admin` marks the provisioning super-admin.
- **Backfill (in-migration, idempotent):** insert the `default` org+project *before* the FKs validate (else the FK add fails on the populated Neon DB); enroll every existing user into `default` mirroring their global role; promote existing admins to `is_platform_admin`. `createUser` now does the same for new users.

Deferred to later phases (must be handled before a **second** project/org exists):
- **PK collision (Phase 2, hard blocker):** `woo_products`/`woo_orders`/`woo_order_items` PKs are the WooCommerce ids, and `customer_product_stats`/`product_replenishment`/`product_cost`/`product_affinity` key on `product_id`. Two stores will reuse the same low integer ids → PK collisions. These PKs must become composite with `project_id` before onboarding a 2nd project. Safe today because there is exactly one project.
- **`sync_state` PK** is `entity`; becomes `(project_id, entity)` when the cron fans out per project (Phase 5).
- **`settings` / `connection_status` stay global** until Phase 5 splits the credentials blob into per-project store creds / per-org config.
- **Composite tenant indexes** deferred to Phase 2 — single-value columns today have no selectivity; add them as `(project_id, <hot column>)` when query-scoping lands.
