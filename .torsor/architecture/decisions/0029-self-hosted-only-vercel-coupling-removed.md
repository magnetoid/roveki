---
type: decision
status: accepted
tags:
- adr
- hosting
- infrastructure
links:
- "[[0003-dual-mode-database-pglite-local-neon-serverless-on-vercel]]"
- "[[0006-vercel-cron-over-inngest-for-scheduled-work]]"
- "[[0019-local-db-backup-before-every-production-deploy]]"
created: '2026-09-13T00:00:00'
updated: '2026-09-13T00:00:00'
rules:
- kind: forbid_pattern
  target: process\.env\.VERCEL
  scope: src/**/*.ts
  severity: warning
  message: "the app is self-hosted; there is no Vercel environment to branch on (ADR 0029). Use NODE_ENV for production, or a named switch such as SYNC_FULL_DISABLED for a host capability."
- kind: forbid_pattern
  target: "@vercel/"
  scope: src/**/*.ts
  severity: warning
  message: "Vercel platform packages are removed (ADR 0029). File storage is src/lib/storage/files.ts; background work is a detached promise."
---

# ADR 0029 — self-hosted only; the Vercel coupling is removed

**Supersedes the hosting half of [[0006-vercel-cron-over-inngest-for-scheduled-work]].
Amends [[0003-dual-mode-database-pglite-local-neon-serverless-on-vercel]]: the
dual-mode split stays, the "on Vercel" half of its title does not.**

The app moved to Docker Compose on Coolify. The Vercel coupling stayed behind,
and a coupling to a platform you no longer run on is not harmless — it is a set
of branches that are permanently false, config files nobody reads, and, as it
turned out, five scheduled jobs that silently stopped.

## What was found

Three things, none of them visible from the code alone:

1. **Five scheduled jobs had not run since the move.** `vercel.json` declared
   the cadences and Vercel Cron called the `/api/cron/*` routes. Nothing calls
   them here. The in-process scheduler ran the sync pipeline and nothing else,
   so campaign sends, inbound IMAP mail, nightly digests, auto-tasks and backups
   had simply not happened — no error, no alert, the worst shape a scheduling
   failure can take.
2. **Every page load made two failed requests.** `@vercel/analytics` and
   `@vercel/speed-insights` fetch a script from `/_vercel/…`, which exists only
   on Vercel's edge. Found by the browser smoke run (ADR 0028), not by reading.
3. **File storage was off.** `BLOB_READ_WRITE_TOKEN` was never set on this host,
   so contact documents, brand assets, landing images and feedback screenshots
   were all unavailable — gracefully, but permanently.

## The decision

**One host. No platform branches.**

- **Scheduling** is `src/lib/runtime/scheduler.ts`: every job, in-process, on
  the cadence `vercel.json` used to declare. Each calls the same library
  function its route calls rather than making an HTTP request to itself. The
  `/api/cron/*` routes remain for manual and external triggering.
- **File storage** is `src/lib/storage/files.ts`, a small disk-backed store over
  `FILE_STORAGE_DIR` — a mounted volume in the container. Replacing Blob was
  clean because there was nothing to migrate: `documents` and `brand_assets`
  were both empty, counted before the change, not assumed.
- **Background work** is a detached promise. `waitUntil` existed because a
  serverless function is killed when its response is sent; a long-running server
  is not.
- **Host capabilities are named switches, not platform sniffing.** A full
  re-import is refused by `SYNC_FULL_DISABLED=1`, which says what it does, and
  not by `process.env.VERCEL`, which says where it is.
- **`NODE_ENV` is the only production signal.** `|| process.env.VERCEL` beside a
  production check had read as if there were a second kind of production.

## What deliberately stayed

- **The AI Gateway.** `AI_GATEWAY_API_KEY` reaches a model gateway that happens
  to be Vercel's. It is a third-party API like Anthropic's or Twilio's, reachable
  from anywhere, and nothing about it is hosting. What went is the assumption of
  an *ambient* identity: off-platform there is no OIDC token, so a key is the
  only way in.
- **The Neon driver.** A `.neon.tech` hostname still selects Neon's HTTP driver.
  Neon is a Postgres provider, not a platform lock-in, and the branch costs a
  hostname test.

## What was lost, and why that is acceptable

The proxy's "required-2FA" pre-check read the policy from Vercel Edge Config so
an unenrolled user was redirected before any page's server component ran. The
proxy runs in the edge runtime and cannot read Postgres, so there is no
self-hosted equivalent. Nothing is weaker for its removal: that check was
explicitly defence-in-depth, it returned `undefined` on this host and had
therefore been inert since the move, and enforcement is — and always was —
`requireUser()` plus the AppShell enrollment gate.

## The guards

Two `forbid_pattern` rules, in the frontmatter above: `process.env.VERCEL` and
`@vercel/` imports under `src/`. The registry-vs-schedule test that used to
compare `JOBS` against `vercel.json` now compares it against the scheduler
itself — the same guarantee, checked against the code that actually runs the
work rather than against a config file that could be stale.
