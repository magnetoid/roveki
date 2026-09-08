---
type: decision
status: accepted
tags:
- adr
- refactor-2026-07
links:
- "[[0020-blessed-api-route-shape]]"
created: '2026-07-21T00:00:00'
updated: '2026-07-21T00:00:00'
rules:
- kind: forbid_pattern
  target: requireRole\("
  scope: src/app/api/*route.ts
  severity: error
  message: "inline role-list drifts from nav — use requireRole(...ROLE_SETS.x) from @/lib/roles (adminOnly | managerUp | salesUp | commerceSalesUp | supportUp)"
- kind: forbid_pattern
  target: guardRole\("
  scope: src/app/api/*route.ts
  severity: error
  message: "inline role-list drifts from nav — use guardRole(...ROLE_SETS.x) from @/lib/roles (adminOnly | managerUp | salesUp | commerceSalesUp | supportUp)"
---

# ADR 0022 — Role gates use ROLE_SETS, not inline role-lists

API route handlers gate on named role sets from `@/lib/roles`, never a
hand-spelled allow-list:

```ts
await requireRole(...ROLE_SETS.salesUp);      // not requireRole("admin","manager","sales","crm")
const off = await guardRole(...ROLE_SETS.managerUp);
```

## Why

The same allow-list was spelled inline at ~175 call-sites. That let the API
gate drift from nav visibility — the concrete bug this fixed was the `crm`
role seeing "Segments & lists" in its menu while the Segments APIs, gated
`("admin","manager","sales")`, 403'd it (ADR-0020's blessed shape standardized
the *mechanism*; this standardizes the *membership*).

`ROLE_SETS` (roles.ts) is the single source of truth, mirrored against nav:

- `adminOnly` — platform/settings surface.
- `managerUp` — rank ≥ 3 (manager, admin).
- `salesUp` — rank ≥ 2 INCLUDING the commerce-blind `crm` role (the CRM/marketing domain).
- `commerceSalesUp` — `salesUp` MINUS `crm` (store/orders/revenue endpoints — a named, intentional exclusion).
- `supportUp` — front-line support + the commerce-sales set (crm excluded).

Membership follows role rank except that `crm` shares the sales rank but is
commerce-blind, so the commerce-facing sets name the exclusion explicitly
rather than slicing by rank.

## Enforcement

`route-auth-matrix.test.ts` snapshots the EFFECTIVE role membership of every
(route, method) — it expands `...ROLE_SETS.x` to the underlying roles, so a
literal list and its named-set equivalent compare equal. Any change to
who-can-call-what is a reviewable snapshot diff. The forbid_pattern rules above
keep new inline lists out.
