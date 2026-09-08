---
type: decision
status: accepted
tags:
- adr
links: []
created: '2026-07-04T01:42:55'
updated: '2026-07-04T01:42:55'
rules: []
---

# ADR 0016: AI-analytics: LLM narrates SQL-computed numbers, never fabricates

## Context
The analytics surface (Overview + Analytics deep-dive) was static charts with generic "how to use" copy. An owner-approved plan (docs/superpowers/specs/2026-07-04-ai-analytics-upgrade-design.md) adds AI on top. The risk with AI analytics is silent hallucination — the model inventing figures. The app already runs AI via the Vercel AI Gateway (default google/gemini-2.5-flash, provider-qualified ids, no Anthropic key) with a strict grounding pattern in ai-summary.ts.

## Decision
Every analytics figure is computed deterministically in SQL; the LLM only narrates the pre-computed facts and is instructed to use ONLY those numbers (never invent orders/products/dates/figures), attributing causes cautiously ("associated with", not proven). AI degrades gracefully to a deterministic templated narrative when unconfigured. AI proposes / humans approve for anything that writes or sends. Phase 1 shipped (commits 892fe94/e182577/fedde15): (1) Overview "what changed & why" insight card + KPI anomaly detection (median/MAD modified-z, src/lib/analytics/anomaly.ts, unit-tested) via computeStoreInsights()+narrateInsights() in src/lib/analytics/insights-ai.ts and /api/insights/narrative (per-period TTL cache); (2) store-wide cross-sell opportunity board from product_affinity (src/lib/analytics/cross-sell.ts); (3) opt-in chart-level "explain" (/api/insights/explain). Also: Analytics deep-dive is now date-range aware (deepdive.ts Win re-derives period charts from raw woo_orders/woo_order_items; cohorts+RFM stay all-time). Keep inc-VAT revenue vs ex-VAT customer/product spend distinct in all new figures.

## Consequences
New analytics AI features must compute numbers in SQL and pass them to the model as a facts block; never let the model produce figures. maxTokens must be raised above the 500 default for JSON responses (a known aiComplete trap). Next (owner-greenlit): Phase 2 predictive layer as SQL heuristics in recompute.ts — predicted_clv as a NEW column (parallel to the existing clv=total_spent copy until validated) + continuous churn/at-risk probability.
