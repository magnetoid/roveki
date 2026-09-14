---
type: decision
status: accepted
tags: [adr, product, north-star]
links:
- "[[0002-crm-north-star-the-five-customer-outcome-goals]]"
- "[[0012-in-app-automation-engine-approval-first-not-omnisend-handoff]]"
- "[[0016-ai-analytics-llm-narrates-sql-computed-numbers-never-fabricates]]"
- "[[0030-medusa-is-a-second-store-source-into-the-same-mirror]]"
---

# ADR 0001 — What Roveki is: CRM and marketing automation, agentic AI, for ecommerce

This is the first decision because everything else is judged against it. When a
proposed feature does not fit the sentence below, the answer is no, however good
the feature is.

## The decision

**Roveki is a CRM and marketing automation application for ecommerce, and it is
agentic: the software does the work and asks a person to approve it, rather than
presenting a dashboard and waiting to be read.**

Four claims, each load-bearing:

- **CRM.** The customer is the unit of work — one profile holding orders, notes,
  tasks, deals, conversations, health and margin. Not a reporting tool with
  contact records bolted on.
- **Marketing automation.** Campaigns, journeys, segments and triggered sends
  are first-class and run *here*, not handed off to a third-party sender that
  owns the customer relationship (ADR 0012).
- **Agentic.** The app proposes: the next action, the draft reply, the day's
  worklist, the reorder that is due. A person approves or edits. Work that
  arrives already done is the product; a screen of numbers is not.
- **For ecommerce.** A store is the spine. Orders, products and customers flow
  in from a commerce platform and every derived figure is computed from them.

## What follows from it

- **A store connector is core, not a plugin.** WooCommerce and Medusa are the
  two supported sources today (ADR 0030), both read-only, both writing the same
  mirror. Supporting a second kind of store is a product requirement, not a
  favour to one customer.
- **AI narrates, it does not invent.** Agentic means the app acts on computed
  facts, so every figure an AI surface states is computed in SQL first and
  narrated second (ADR 0016). An agent that makes numbers up is worse than no
  agent.
- **Approval-first is a product stance, not caution.** The automation engine
  materialises a draft and waits for a person on anything that reaches a
  customer. That is what makes "agentic" safe enough to leave switched on.
- **The five outcomes still rank the work.** Retention, reactivation, VIP
  protection, sales follow-up, and one place to manage every important customer
  interaction (ADR 0002). This ADR says what the app *is*; 0002 says which of
  the things it could do come first.

## Honest status

The CRM, the marketing automation and the ecommerce spine are built. The agentic
half is real but partial: the worklist, reorder prediction, draft replies, AI
summaries and the analytics narration exist; broad autonomous action does not,
and should arrive one approved surface at a time rather than as a mode.

This ADR records the direction so that "does this make the app more agentic?" is
a question with a settled answer about what we are building, not a debate
reopened per feature.

## On torsor-helper

Superseding the original ADR 0001, which recorded adopting torsor-helper: that
still holds — markdown under `.torsor/` is the source of truth and the index is
derived and disposable. Its note that future ADRs would carry machine-readable
`rules:` in frontmatter no longer applies; those rules were removed on
2026-09-14, and the guard tests under `src/lib/build/`, `src/lib/runtime/` and
`src/lib/test/` are what enforce architecture now.
