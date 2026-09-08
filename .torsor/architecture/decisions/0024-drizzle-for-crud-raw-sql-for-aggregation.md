---
type: decision
status: accepted
tags:
- adr
- refactor-2026-07
- database
links:
- "[[0015-adopt-typescript-best-practices]]"
created: '2026-07-23T00:00:00'
updated: '2026-07-23T00:00:00'
rules:
- kind: forbid_pattern
  target: getClient\(
  scope: src/lib/crm/*.ts
  severity: warning
  message: "prefer the drizzle query builder for row-level CRUD in src/lib/crm (ADR 0024). Raw getClient()/.query() is reserved for aggregations/CTEs/window-fns; if this is a genuine aggregation, add it to the baseline with a one-line note. Existing sites are grandfathered."
---

# ADR 0024 — drizzle for row-level CRUD; raw SQL is legitimate (and permanent) for aggregation

The codebase reads the database two ways: the drizzle query builder and
hand-written SQL via `getClient().query(...)`. Both are correct, for different
jobs. This ADR records **which tool for which job** and installs a ratchet so
the split stops drifting.

## The policy

- **drizzle for row-level CRUD** — selecting/inserting/updating rows by key or a
  simple filter, with straightforward joins. Type-safe, refactor-safe, and the
  majority idiom. New CRUD reads/writes use drizzle.
- **Raw SQL is legitimate and permanent for aggregation** — `GROUP BY`/`HAVING`,
  CTEs, window functions, `UNION ALL` feeds, `date_trunc` rollups, jsonb
  gymnastics, and bulk rebuilds. Rewriting these in a query builder *reduces*
  clarity. These stay raw SQL forever.

## Permanently-allowlisted (raw SQL by design — never flagged)

These modules are aggregation/analytics engines; the rule below does not scope
them, so they are free to use raw SQL:

- `src/lib/analytics/pulse.ts`, `src/lib/analytics/deepdive.ts` (+ the rest of
  `analytics/` — RFM, replenishment, cohort maths)
- `src/lib/campaigns/engine.ts`, `src/lib/automation/engine.ts` (the batch
  send/step engines — **do not touch**)
- the recompute pipeline (`src/lib/**/recompute*`)

## Grandfathered aggregation inside `src/lib/crm`

Some `crm/` files are themselves aggregation and stay raw SQL — most notably
**`companies.ts`** (every function is a `GROUP BY`/`HAVING` rollup, a
count-over-subquery, or the `UNION ALL` account activity feed) plus
`deal-analytics.ts`, `dashboard.ts`, `tracking.ts`, and the account rollups in
`customer-profile.ts`. These are recorded in `.torsor/baseline.json` as accepted
debt, not violations.

## What changed to earn this ADR

`crm/deals.ts` (v0.5.110) moved its three remaining raw readers to drizzle so
the module is uniformly drizzle like its sibling `listDealsForCustomer` —
behaviour pinned identical by `deals.characterization.test.ts` before/after.
`contacts.ts` was already drizzle. That leaves the `crm/` raw-SQL sites as
genuine aggregation.

## Enforcement

The `forbid_pattern` rule flags **new** `getClient(` entry points in
`src/lib/crm/**` (a `warning`, not a hard error — a genuine new aggregation is a
legitimate reason to add a baseline entry with a note). Existing sites are
grandfathered via `--update-baseline`. The permanently-allowlisted engines above
are out of scope by construction. The intent: a new row-level CRUD read in the
CRM domain should reach for drizzle, and anyone adding raw SQL there makes a
conscious, reviewed choice.
