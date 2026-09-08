---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-24T22:27:17'
updated: '2026-06-24T22:27:17'
rules: []
---

# ADR 0009: Surface the next best action, not just data

## Context
Staff are time-poor; a profile that only displays data still leaves them to figure out what to do. Complements the north-star (0002) and the unified-profile rule (0004) by defining the operating behavior on top of the data.

## Decision
The CRM must help sales/support (1) understand each customer instantly and (2) identify the next best action — concretely: reorder/cadence prompts, win-back for lapsed buyers, VIP protection signals, and follow-up nudges. Opportunity prompts (lib/crm/opportunities.ts), the salesperson dashboard, and the playbook are first-class; each profile should surface a recommended action, not just history.

## Consequences
New features should answer "what should the rep do next?" Retention, reactivation, and VIP management are the action categories the engine must keep generating prompts for. Health score, cadence due-status, and complaints feed the next-best-action logic.
