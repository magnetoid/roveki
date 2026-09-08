---
type: commands
status: active
tags:
- commands
links: []
created: '2026-07-01T00:55:30'
updated: '2026-07-01T00:55:30'
---

# Project Commands

- **backfill**: `pnpm backfill` — full WooCommerce history import; run LOCALLY (exceeds serverless limits), targets Neon when DATABASE_URL set
- **build**: `pnpm build` — next build (production); needs a few GB free disk
- **db:generate**: `pnpm db:generate` — generate a migration from src/db/schema.ts changes
- **db:migrate**: `pnpm db:migrate` — apply Drizzle migrations; PGlite local, Neon when DATABASE_URL set. Additive-only against prod.
- **db:reset**: `pnpm db:reset` — wipe local PGlite (.pgdata) + re-migrate; use before first real sync to avoid seed-ID collisions
- **dev**: `pnpm dev` — dev server at localhost:3000 (login required)
- **lint**: `pnpm lint` — eslint; scope to changed files with: npx eslint &lt;paths&gt;
- **test**: `pnpm test` — Node test runner over src/**/*.test.ts (pure-logic unit tests)
- **typecheck**: `pnpm typecheck` — tsc --noEmit (strict)
