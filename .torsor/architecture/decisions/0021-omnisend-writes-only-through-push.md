---
type: decision
status: accepted
tags:
- adr
- refactor-2026-07
links:
- 0008-omnisend-pushes-never-alter-subscription-consent.md
rules:
- kind: forbid_pattern
  target: api\.omnisend\.com
  scope: src/app/*
  severity: error
  message: "Omnisend HTTP calls live in src/lib/omnisend only — route handlers never talk to the API directly"
- kind: forbid_pattern
  target: 'method: "(POST|PUT|PATCH|DELETE)"'
  scope: src/lib/omnisend/pull.ts
  severity: error
  message: "pull.ts is read-only — Omnisend writes go through push.ts behind isOmnisendWriteEnabled() (ADR 0008/0021)"
---

# ADR 0021 — Omnisend writes only through push.ts

Companion to ADR 0008 (pushes never send `channels`). Two structural rules:

1. No module outside `src/lib/omnisend/` speaks to `api.omnisend.com` — the
   consent-safety invariants (no `channels`, `isOmnisendWriteEnabled()` gate)
   only hold if every call goes through the one client.
2. `pull.ts` is read-only. All writes (contact upsert, tag/segment push) live
   in `push.ts` behind the double gate `isOmnisendConfigured() &&
   isOmnisendWriteEnabled()`.

The executable twin of ADR 0008 (a characterization test asserting pushed
payloads never contain a `channels` key) lands with the omnisend test suite —
these regex rules are the structural half.
