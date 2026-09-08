---
type: decision
status: accepted
tags:
- adr
- refactor-2026-07
- multi-tenant
links:
- "[[0013-pivot-to-multi-tenant-multi-project-shared-db-row-level-security]]"
created: '2026-07-21T00:00:00'
updated: '2026-07-21T00:00:00'
rules:
- kind: forbid_pattern
  target: \.insert\(\s*(organizations|projects)\s*\)
  scope: src/**/*.ts
  severity: error
  message: "single-tenant until W7 — creating a 2nd org/project needs composite Woo PKs + a scoped DB client + RLS first (ADR 0023). Do not add tenant provisioning yet."
---

# ADR 0023 — Single-tenant ('default') until W7; no 2nd project before the prerequisites

The multi-tenant pivot (ADR 0013) added `org_id`/`project_id` scope columns to
~40 tables, but **only those columns**. The app runs entirely on the seeded
`DEFAULT_ORG_ID` / `DEFAULT_PROJECT_ID` (`"default"`) — there is no project
resolver, no provisioning flow, and no isolation enforcement. This ADR records
that a **second org/project must not be created** until the isolation work
lands, and installs a guard that flags anyone who starts building it.

## Why a second tenant would break today (the collision map)

- **WooCommerce mirror PKs are global.** `woo_orders`, `woo_customers`,
  `woo_products` etc. are keyed on the WooCommerce id. Two stores would collide
  on the same PK and overwrite each other. **This is the hard blocker (W7).**
- **No scoped DB client.** Queries filter by `project_id` only where a developer
  remembered to; there is no enforced scoping. A new project's reads/writes
  would leak across the boundary.
- **No Row-Level Security.** RLS was the ADR-0013 isolation mechanism; it is not
  implemented. `org_id`/`project_id` are advisory columns, not a security
  boundary.
- **Cache keys lack `project_id`.** `cached(key, …)` keys are store-wide with no
  tenant prefix, so a 2nd project would serve another's cached KPIs/aggregates.
- **Recompute is global.** The analytics/RFM/segment rebuild pipeline rewrites
  rows without a project filter — it would clobber every project at once.

## What "W7" must deliver before a 2nd project is allowed

1. **Composite Woo PKs** (`(project_id, woo_id)`) across the mirror tables — the
   hard blocker.
2. A **scoped DB client** that pins every query to the active project, so
   isolation isn't per-call discipline.
3. **Postgres RLS** policies on the scoped tables (the ADR-0013 mechanism).
4. **`project_id` in cache keys** + busting scoped per project.
5. A **project resolver** (active org/project from the session) feeding all of
   the above.

## Enforcement

The forbid_pattern rule above flags any `db.insert(organizations|projects)` in
`src/` — the app has none today (the `"default"` rows are seeded by migration;
the test fixture re-seeds them with raw SQL, which the rule does not match). If
someone begins building tenant provisioning, CI points them here. Until W7
ships, **do not insert a second org or project** in any environment — the data
would interleave irrecoverably across the global keys above.
