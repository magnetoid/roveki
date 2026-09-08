---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-24T22:26:49'
updated: '2026-06-24T22:26:49'
rules:
- kind: forbid_pattern
  target: method:\s*['"](POST|PUT|PATCH|DELETE)
  scope: src/lib/woo/*
  severity: error
  message: "WooCommerce is READ-ONLY \u2014 no write HTTP methods in src/lib/woo/\
    \ (charter non-negotiable)"
---

# ADR 0007: WooCommerce access is strictly read-only

## Context
Derma syncs from the live dermadirect.co.uk store. Any write to WooCommerce risks corrupting real customer/order data. The store is the source of truth owned outside this app.

## Decision
The app issues only GET requests to the WooCommerce REST API. The Woo client (src/lib/woo/) never POSTs/PUTs/PATCHes/DELETEs. Order rows store specific extracted columns (raw stays null); detail enrichment is a fields-only read re-sync.

## Consequences
No write path to Woo exists or may be added. A guard rule flags any write-method literal introduced under src/lib/woo/. Verified GET-only as of seeding.
