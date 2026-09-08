---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-24T22:26:53'
updated: '2026-06-24T22:26:53'
rules:
- kind: forbid_pattern
  target: 'channels\s*:'
  scope: src/lib/omnisend/push.ts
  severity: error
  message: "Omnisend push must not send `channels` \u2014 it would alter subscription/consent\
    \ (charter non-negotiable)"
---

# ADR 0008: Omnisend pushes never alter subscription/consent

## Context
The app pushes tags/segments to Omnisend for marketing workflows. Sending a `channels` object on a contact write would change the contact's subscription/consent status — a compliance and trust violation.

## Decision
Omnisend write payloads (src/lib/omnisend/push.ts) send tags/segment membership only and NEVER include a `channels` field, so subscription/consent is left untouched. Consent remains owned by Omnisend; the app only reads it (future §7 read integration).

## Consequences
A guard rule flags a `channels:` payload key appearing in push.ts. The upcoming Omnisend READ integration may read channel/consent data in client.ts or a new read module — that is allowed; only the push/write path is constrained.
