---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-24T22:25:28'
updated: '2026-06-24T22:25:28'
rules: []
---

# ADR 0004: Customer 360 profile is the product's center of gravity

## Context
Sales and support staff need to understand each customer instantly, contact them from inside the system, and keep a complete timeline of every interaction — rather than stitching together WooCommerce, Omnisend, the help desk, and ad-hoc notes by hand.

## Decision
Every customer has one clickable Customer 360 profile that combines: WooCommerce order history, customer contact details, Omnisend engagement data, help-desk/live-chat communication, internal notes, tasks/reminders, and outbound communication tools. The profile must let staff (a) understand the customer at a glance, (b) contact them from inside the system, and (c) see a complete timeline of every order, message, note, and follow-up.

## Consequences
The profile page (src/app/customers/[key]/page.tsx) is the integration point for all data sources. Currently combines Woo orders/contacts, notes, tasks, deals, tags, AI summary, opportunities, margin, documents, and a timeline. STILL MISSING to fully satisfy this rule: Omnisend engagement (§7), help-desk/live-chat (§6/§15), and outbound communication/send tools (§10) — these are the deferred external integrations and are the prioritized path to completing the profile.
