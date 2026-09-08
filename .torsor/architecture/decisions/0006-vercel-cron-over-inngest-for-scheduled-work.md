---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-24T22:25:37'
updated: '2026-06-24T22:25:37'
rules: []
---

# ADR 0006: Vercel Cron over Inngest for scheduled work

## Context
Task/reorder digest emails need a daily scheduled trigger. Inngest was considered for durable event-driven work but adds a dependency and external account; the current scheduled needs are simple.

## Decision
Use Vercel Cron (vercel.json → /api/cron, authorized by CRON_SECRET) for the daily digest. instrumentation.ts skips the local scheduler on Vercel. Inngest is deferred until durable retried event-driven work (outbound messaging retries, inbound webhooks) actually lands.

## Consequences
No durable retry/backoff yet; acceptable for digests. Revisit Inngest when §10 outbound messaging or inbound webhooks are built.
