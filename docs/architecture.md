# Architecture overview

A one-page map of how the codebase is laid out and the rules that keep it that
way. The authoritative, detailed version lives in
`.torsor/architecture/system-patterns.md`; the *why* behind each rule is in the
ADRs under `.torsor/architecture/decisions/`. This page is the orientation.

## Layers & dependency direction

```
src/app/            Next.js App Router — pages, API routes, server components
   │  (imports)
   ▼
src/lib/<feature>/  Feature modules: woo, analytics, crm, segments, automation,
   │                campaigns, messaging, omnisend, auth, calls, agent, chat,
   │                billing, calendar, compliance, growth, observability, runtime…
   ▼
src/lib/ (kernel)   Shared primitives owned by no feature: session, audit,
   │                plugins, cache, redis, crypto, db-lock, config, brand, utils,
   │                format, html, normalize, validate, fnv, http, channels, roles
   ▼
src/db/             getClient()/getDb() over PGlite (local) + Neon (prod);
                    schema/ package (16 domain files behind a schema.ts shim)
```

**One direction only:** `app → feature → kernel → db`. A feature may use the
kernel and the db; one feature reaches another only through its public surface,
never into its internals. (ADR 0025.)

## Where things go

| You're adding… | Put it… |
|---|---|
| A new DB table | the right domain file in `src/db/schema/` (not the `schema.ts` shim) |
| A new release's changelog | top of `src/lib/changelog/entries-0.5.ts` (+ bump `package.json`) |
| A settings read/write | a `settings/` accessor — **only `settings/core.ts`** touches the row/cache |
| A new feature module | a **feature folder** under `src/lib/` — not the `src/lib` root (kernel-only) |
| A row-level DB read/write | drizzle (`getDb()`); raw SQL only for aggregation/CTE/window (ADR 0024) |
| An API route | the blessed shape: `requireRole` → `guardPlugin` → `parseBody` → `handleApiError` (ADR 0020) |

## Non-negotiables (charter)

- **The store is READ-ONLY** — only GET in `src/lib/woo/*` (ADR 0007) and in
  `src/lib/medusa/*` (ADR 0030). Medusa is the second supported store source and
  writes the same `woo_*` mirror through `medusa_id_map`, so nothing downstream
  knows which store it is reading.
- **Omnisend push never sends `channels`** — it would alter consent (ADR 0008).
- **Login always required**; RBAC admin/manager/sales/support; mutations audited.
- **Secrets only in `.env.local` / the deploy environment** — never committed.
- **Every push bumps version + "What's new"** (ADR 0018). Rollback of a bad
  `main` deploy is **Neon PITR**, not a local dump (ADR 0019, superseded note).
- **Single-tenant (`default`) until W7** — do not create a 2nd org/project (ADR 0023).

## Testing

Shared migration-backed PGlite fixture: `src/lib/test/db.ts` (`installTestDb()`
runs the real `drizzle/*.sql`, so tests never drift from the live schema).
Characterization tests pin behaviour before a risky change — e.g.
`crm/deals.characterization.test.ts` pinned the deals reads across the
raw-SQL→drizzle migration. Gate before every push:
`pnpm typecheck && pnpm lint && pnpm test && pnpm build` + `torsor guard`.

## The 2026-07 refactor

The structure above is the result of the v0.5.79–111 refactor (Track A: test
safety net + consistency sweeps + CI hardening; Track B: god-module splits
behind shims, the `crm/` breakup, the root regroup, the contact-page
decomposition, and the DB-access policy). ADR 0025 records the decomposition;
ADR 0024 the DB-access split. Each phase shipped as its own reversible release.
