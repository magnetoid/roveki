---
type: active-context
status: active
tags:
- active
links: []
created: '2026-07-04T06:07:42'
updated: '2026-07-04T06:07:42'
---

# Active Context

## Current focus
Fixing all 32 verified bugs from the whole-codebase debug audit on branch fix/whole-codebase-debug-2026-07-04, in 8 file-grouped batches (HIGH→MED→LOW), verify + test per batch.

## Open questions
Batches 3 & 5 need safe generated migrations (segments.slug + lead_prospects.placeId → project-scoped unique; gcal googleEventId → unique for upsert) — verify no existing duplicate data breaks them. Tickets + versioning/releases spec paused until fixes land.
