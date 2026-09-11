---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-24T22:25:17'
updated: '2026-09-11T00:00:00'
rules: []
---

# ADR 0003: Dual-mode database: PGlite local / Neon serverless on Vercel

> **AMENDED (v0.5.282, 2026-09-11) — extended, not reversed.** The decision below
> still stands: `src/db/index.ts` picks the driver from `DATABASE_URL` and a
> unified `SqlClient.query(text, params) -> {rows}` keeps callers driver-agnostic.
> What changed is that "set" no longer implies Neon. `neon()` speaks only to
> Neon's HTTP endpoint, so a `DATABASE_URL` pointing at an ordinary Postgres
> server failed at connect time — which made self-hosting impossible rather than
> merely unconfigured. There are now **three** drivers, selected by
> `dbDriver(url)`:
>
> | `DATABASE_URL` | Driver | Transport |
> |---|---|---|
> | unset | PGlite, embedded | in-process |
> | host ends `.neon.tech` | `drizzle-orm/neon-http` | HTTP |
> | anything else | `drizzle-orm/node-postgres` | TCP |
>
> `DATABASE_DRIVER=pg|neon` overrides the hostname test. TLS is inferred — a bare
> hostname or loopback gets none, a public hostname gets TLS with verification
> off, because managed providers present CAs a slim Alpine image does not carry —
> and an explicit `sslmode` always wins. `src/db/migrate.ts` selects the same way,
> so migrations can never run through a different client than the app.
>
> This is what allows deployment as a container (Docker Compose on Coolify, the
> primary target as of v0.5.282) against a Postgres beside the app, Supabase, RDS
> or any standard server. See `DEPLOY.md`.

## Context
PGlite is single-writer and cannot run on Vercel's serverless runtime, but it is ideal for zero-setup local dev. The app must run both locally and on Vercel without code changes.

## Decision
src/db/index.ts selects the driver by presence of DATABASE_URL: unset → embedded PGlite (./.pgdata); set → Neon serverless Postgres via @neondatabase/serverless + drizzle-orm/neon-http. A unified SqlClient.query(text, params) → {rows} interface wraps both so callers are driver-agnostic.

## Consequences
Scripts must use closeDb() not client.close(); neon-http has no client.exec (use client.query). Backfills run locally against the production database by setting DATABASE_URL (and on a long-running container are no longer needed at all — a full re-import fits, so the UI does it). Migrations apply to both via drizzle-kit.
