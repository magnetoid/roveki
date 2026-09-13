---
type: decision
status: accepted
tags:
- adr
- refactor-2026-07
- architecture
links:
- "[[0015-adopt-typescript-best-practices]]"
- "[[0024-drizzle-for-crud-raw-sql-for-aggregation]]"
created: '2026-07-23T00:00:00'
updated: '2026-07-23T00:00:00'
---

# ADR 0025 — Structural decomposition: frozen kernel, feature folders, god-modules behind shims

The app grew ~30 versions in a month; feature velocity outran structure. By
2026-07 the shape had four problems: **god-modules** (`db/schema.ts` 2,019 LOC,
`lib/changelog.ts` 1,827, `lib/settings.ts` 1,276, `app/contacts/[key]/page.tsx`
1,004); **`src/lib/crm` was a 76-file junk drawer** mixing core CRM with
calls/agent/chat/billing/calendar/compliance/growth; **57 loose files at the
`src/lib` root**; and no stated dependency direction. Track B of the 2026-07
refactor (v0.5.79–111) fixed the structure without changing behaviour.

## Decision

1. **One dependency direction:** `app/ → lib/<feature> → kernel → db`. A feature
   may use the kernel and `db`; cross-feature use goes through the target's
   public surface, never into its internals.

2. **A frozen kernel at the `src/lib` root** — shared primitives no single
   feature owns: `session`, `audit`, `plugins`, `cache`, `redis`, `crypto`,
   `db-lock`, `config`, `brand`, `utils`, `format`, `html`, `normalize`,
   `validate`, `fnv`, `http`, `channels`, `roles`. **New feature code does not
   land at the root** — it goes in a feature folder. (Convention, enforced in
   review; the kernel list is the allowlist.)

3. **Feature folders under `src/lib/`.** B2 lifted 8 domains out of `crm/`
   (`calls`, `agent`, `chat`, `billing`, `calendar`, `compliance`, `growth`, and
   the inbox/notification/template modules merged into `messaging`); ~40 genuine
   CRM files stayed. B3 regrouped the loose root files into `auth/`,
   `observability/`, `runtime/`.

4. **God-modules become packages behind a permanent one-line re-export shim.**
   `db/schema.ts`, `lib/settings.ts`, `lib/changelog.ts`, and since 0.5.298/299
   `lib/woo/sync.ts`, `lib/automation/engine.ts`, `lib/backup/core.ts` and
   `lib/connectors/wordpress-plugin.ts`, each `export * from "./<pkg>/index"`. The high fan-in importers (schema 125,
   settings 154, session 285) never churned. Split-specific invariants:
   - **schema:** proof obligation was a `drizzle-kit generate` **empty diff** —
     the split is table-identical, just reorganised into 16 domain files + a
     `_core` (shared helpers + hub tables) + a barrel. `drizzle.config.ts`
     points at the barrel.
   - **settings:** **only `settings/core.ts` touches the row + cache**; the four
     load-bearing invariants (atomic DB-level `jsonb ||` merge never RMW; nested
     objects written whole under one top-level key; `cache = null` after every
     write; empty-string-clears-field) live there and nowhere else.
   - **changelog:** stays data-as-code; **new releases append to
     `changelog/entries-0.5.ts`** (current-minor file), not the shim.
   - **woo/sync:** split on the section markers the file already carried
     (`shared`, `catalog`, `customers`, `orders`, `contacts`, `reconcile`,
     `lock`, `runner`); `index.ts` re-exports exactly the old public surface.
     The import graph inside the package is a DAG with `runner` at the top and
     `lock` on its own so `orders` (push-write lock) never imports the runner
     (sync lock). The in-process "running" flag lives in `lock.ts` behind
     `setRunning()`, and the unbudgeted-loop guard keys name the new files.
   - **automation/engine:** `deps` (the injectable IO boundary) → `interpreter`
     (pure control flow) → `effects` (the DB-backed implementations) →
     `enroll` → `runner`. The interpreter still takes its effects by injection,
     which is what keeps it testable without a database.
   - **backup/core:** `registry` (what is backed up), `dump`, `archive`,
     `restore`, `self-test`, `runner`. Keyset pagination stays in `dump` and
     nowhere else.
   - **connectors/wordpress-plugin:** one module per part of the generated
     plugin, concatenated in `index.ts`, plus `zip.ts`. Proof obligation was a
     **byte-identical** PHP and .zip across every config combination, and a
     test now asserts each part appears exactly once in the assembled file.

5. **Page decomposition (B4).** `contacts/[key]/page.tsx` keeps the whole
   data-loading prologue and composes 25 typed panel server components under
   `contacts/[key]/components/` — pure lifts, rendered DOM byte-identical.

## How it was kept safe

Every move: `git mv` (history preserved) + rewrite the string-literal import
specifiers, with **the compiler as ground truth** (a cross-boundary relative
import that broke was caught by `tsc`, not by eye). One domain per release,
each through the full gate (typecheck/lint/test/build + `torsor guard`) with a
changelog entry, each independently `git revert`-able. Companion policy:
ADR 0024 (drizzle for CRUD, raw SQL for aggregation).

## Status

Track A (safety net + consistency, A0–A6) and Track B (B1 splits, B2 crm
breakup, B3 root regroup, B4 page decomposition, B5 DB-access policy) shipped
across v0.5.79–111. `system-patterns.md` reflects the resulting layout.
