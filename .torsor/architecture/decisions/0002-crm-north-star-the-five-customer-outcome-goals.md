---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-24T22:25:13'
updated: '2026-06-24T22:25:13'
rules: []
---

# ADR 0002: CRM north-star: the five customer-outcome goals

## Context
Roveki pivoted from an analytics tool into a Customer 360 CRM. Without an explicit objective, feature work risks sprawling into analytics for its own sake. The team needs a single yardstick to prioritize and to judge whether a proposed feature is worth building.

## Decision
The CRM exists to serve five customer outcomes: (1) increase retention, (2) improve reactivation, (3) protect VIP accounts, (4) improve sales follow-up, and (5) give the team a single place to manage every important customer interaction. Every feature is evaluated against these five — if it moves none of them, it is not a priority.

## Consequences
Roadmap prioritization (e.g. Omnisend read, reorder cadence, win-back, VIP protection, complaints) is justified by which of the five outcomes it advances. Pure-analytics additions with no operating action are deprioritized.
