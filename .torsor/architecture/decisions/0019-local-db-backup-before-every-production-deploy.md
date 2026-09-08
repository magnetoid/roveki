---
type: decision
status: superseded
tags:
- adr
links: []
created: '2026-07-07T18:18:19'
updated: '2026-07-23T00:00:00'
rules: []
---

# ADR 0019: Local DB backup before every production deploy

> **SUPERSEDED (v0.4.61, reaffirmed 2026-07-23).** Rollback of a broken `main`
> deploy is now **Neon Point-in-Time Restore / branch restore** — server-side,
> instant, and with **zero data-transfer egress**. The hard pre-push block
> described below was **removed**: pulling the whole DB over the wire before
> every push metered enough egress to exhaust Neon's data-transfer quota (which
> took production down). The local `pnpm db:backup:local` snapshot is now an
> **optional occasional off-platform copy**; the `.githooks/pre-push` hook only
> **reminds** (non-blocking) when none exists in the last 7 days. The hard
> pre-push blocks are version bump + "What's new" entry (ADR 0018) only. The
> `buildArchive`/`db:restore:local` engine and the reasoning below are retained
> for the optional path. See AGENTS.md → charter for the current rule.

## Context
A production deploy (push to `main` → Vercel prod build runs `tsx src/db/migrate.ts`) applies pending migrations to the shared Neon database. A schema/data problem (e.g. the migration-drift incident where email_accounts.provider was missing) can only be reverted quickly if a pre-deploy snapshot exists locally. The app's scheduled backups go to Google Drive, not the local machine, and in-app Restore was removed from the UI.

## Decision
Before any push to `main`, take a LOCAL database snapshot with `pnpm db:backup:local` (reuses the drift-proof `buildArchive` engine; writes a gzipped archive to the gitignored `backups/local/`). Quick revert with `pnpm db:restore:local <file>` (upsert by primary key). Enforced by the `.githooks/pre-push` hook: a push whose remote ref is `refs/heads/main` is blocked unless a `backups/local/*.json.gz` was written in the last 20 minutes. Bypass a genuine exception with `git push --no-verify`. Documented as a non-negotiable principle in AGENTS.md.</decision>
<parameter name="consequences">Every production deploy is preceded by a fresh local snapshot, enabling a fast data revert. Restore is upsert-only: it heals changed/deleted rows but does not remove rows created after the snapshot or revert schema/migrations — for a full point-in-time revert use Neon branching/PITR. Preview pushes (`HEAD:preview`) are exempt, so the snapshot runs once per deploy. The full dump reads the whole DB, so it adds time before a main push.

## Consequences
