---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-26T00:12:33'
updated: '2026-06-26T00:12:33'
rules:
- id: web-research-first
  text: Web-research the latest APIs/approaches (WebSearch/WebFetch) before implementing
    non-trivial features; verify against in-repo docs/types.
---

# ADR 0010: Always web-research latest tech before implementing

## Context
The stack moves fast and diverges from training data (AGENTS.md warns this Next.js has breaking changes; ai SDK v6, Tailwind v4, base-ui, etc. all differ from older defaults). Implementing from memory risks using stale/removed APIs.

## Decision
Always use web research (WebSearch/WebFetch) to confirm the latest tech info, library APIs, and recommended approaches/patterns before implementing, instead of relying on training-data assumptions. Pair it with reading the in-repo docs/types.

## Consequences
Slightly more upfront lookup, but fewer wrong-API/outdated-pattern mistakes; design choices reflect current best practice.
