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

`src/lib/test/single-tenant.test.ts` is the tripwire: a static source scan that
fails the build the moment someone starts writing tenant provisioning. The app
inserts no org or project today (the `"default"` rows are seeded by migration).
A pattern rule used to flag the inserts too; it is gone with the rest, and the
test is the check that remains — which is the one that runs in CI anyway. Until W7
ships, **do not insert a second org or project** in any environment — the data
would interleave irrecoverably across the global keys above.
