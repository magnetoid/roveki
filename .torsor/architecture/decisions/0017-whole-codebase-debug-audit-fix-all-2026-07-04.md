---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-07-04T06:07:47'
updated: '2026-07-04T06:07:47'
rules: []
---

# ADR 0017: Whole-codebase debug audit + fix-all (2026-07-04)

## Context
Ran an 18-finder + adversarial-verify multi-agent workflow over ~63k LOC. 32 bugs verified despite green typecheck/lint/148 tests. Four breach the non-negotiable charter: (1) email consent gate reads coarse contact status and ignores per-channel emailStatus (PECR/consent breach); (2) /analytics renders customer PII/revenue with no active-user check, so a deactivated user's 30-day cookie retains access; (3) segment PATCH spreads raw JSON into Drizzle .set() → mass-assignable tenant/push columns, unaudited; (4) contact merge orphans calls/payment_links/lead_prospects to the deleted loser key.

## Decision
Fix all 32 on branch fix/whole-codebase-debug-2026-07-04, ordered HIGH→MED→LOW and grouped by file to avoid collisions, with typecheck+lint+test after each batch and a per-batch commit. A shared useAbortableFetch hook resolves the three UI fetch-race findings at once. The tickets + deploy-versioning/releases feature spec is paused until the fixes land.

## Consequences
