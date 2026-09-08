---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-24T22:25:17'
updated: '2026-06-24T22:25:17'
rules: []
---

# ADR 0003: Dual-mode database: PGlite local / Neon serverless on Vercel

## Context
PGlite is single-writer and cannot run on Vercel's serverless runtime, but it is ideal for zero-setup local dev. The app must run both locally and on Vercel without code changes.

## Decision
src/db/index.ts selects the driver by presence of DATABASE_URL: unset → embedded PGlite (./.pgdata); set → Neon serverless Postgres via @neondatabase/serverless + drizzle-orm/neon-http. A unified SqlClient.query(text, params) → {rows} interface wraps both so callers are driver-agnostic.

## Consequences
Scripts must use closeDb() not client.close(); neon-http has no client.exec (use client.query). Backfills run locally against Neon by setting DATABASE_URL. Migrations apply to both via drizzle-kit.
