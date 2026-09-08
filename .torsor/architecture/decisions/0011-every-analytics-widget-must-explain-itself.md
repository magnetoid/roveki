---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-06-26T11:52:29'
updated: '2026-06-26T11:52:29'
rules:
- id: analytics-widget-description
  description: Analytics widgets (Card with a chart/table/leaderboard in analytics
    pages) should include a CardDescription explaining what it shows and how to use
    it.
  applies_to: src/app/analytics/**
---

# ADR 0011: Every analytics widget must explain itself

## Context
Analytics pages (the /analytics dashboard, /analytics/website, and any new analytics/reporting views) present charts and tables to non-analyst staff (sales/support). Bare titles like "RFM grid" leave users guessing what a widget means or what to do with it, so insights go unused. The user asked that every analytics widget carry a description and a how-to-use explanation.

## Decision
Every analytics widget (chart, table, stat group) must render a short description stating (1) what it shows and (2) how to use it ("How to use: ..."). Use CardDescription under CardTitle for card-based widgets, or a muted helper paragraph for stat strips. A new analytics widget is not done until it has this.

## Consequences
Slightly more markup per widget, but analytics become self-serve for non-analysts. Reviewers should reject new analytics widgets shipped without a what + how-to-use description.
