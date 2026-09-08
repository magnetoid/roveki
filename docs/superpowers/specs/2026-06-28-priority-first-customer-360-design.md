# Priority-First Customer 360 + Unified Action History — Design

Date: 2026-06-28
Source: `docs/research/2026-06-26-product-feature-analysis-and-improvement-strategy.md` §1 (Customer 360 CRM → Improvement Strategy, Recommendations 1 & 2)

## Context

The Customer 360 was a long vertical stack of ~18 panels with no action-first
ordering, and its "Timeline" only merged orders/notes/tasks/messages. The
strategy doc's #1 feature recommendation is to (1) lead the profile with a
priority summary and push secondary panels into progressive disclosure, and
(2) turn the timeline into a true **unified action history** spanning every
interaction with filters. This was selected as the first "documented but not
implemented" initiative to build.

## What was built

### Rec 1 — Priority-First layout
- **`PriorityRail`** (`src/components/customers/priority-rail.tsx`) — a
  collapsible card at the top of the profile (after the badges) showing:
  AI **next best action** (headline), **tasks** (overdue/today/open + next),
  **reorder** risk (status badge + days), **status** (health/VIP), and
  **last contact** (most recent inbound message or website visit). Collapsed
  header still surfaces an "overdue" / reorder badge.
- **Progressive disclosure** — the three lowest-frequency panels (Website
  activity, Omnisend, Documents) are wrapped in the existing
  `CollapsibleSection`, collapsed by default. High-value panels (AI summary,
  opportunities, KPIs, order history, reorder cadence, product intelligence,
  notes/tasks, deals) stay expanded.

### Rec 2 — Unified Action History
- **`src/lib/crm/action-history.ts`** — `buildActionHistory()` merges orders,
  notes, tasks (+ completions), in/out messages, **deals**, **web-push sends**,
  and **important website events** (noise like raw pageviews/scroll/clicks is
  filtered out) into one normalized, newest-first `ActionEvent[]` with
  actor/source labels. `listPushSends()` reads `push_log` where
  `target = "customer:<key>"`. `actorsOf()` derives the people filter.
- **`ActionHistory`** (`src/components/customers/action-history.tsx`) — a client
  component with **type / person / date** filters and incremental "show more".
  Replaces the old server `CustomerTimeline` (deleted).

## Data flow

The profile page already loads every source (orders, notes, tasks, messages,
deals, website `events`); we added `listPushSends` to its `Promise.all`, build
the event list and the rail summary on the server, and pass serializable props
(ISO timestamps) to the two client components.

## Out of scope (follow-ups)

- Role-based default views (sales/support/admin) for the rail/panels — the doc's
  Rec 1 step 3; deferred.
- Persisted per-user layout/beta toggle.

## Verification

- `tsc --noEmit` clean, `pnpm build` clean, `pnpm test` 31/31 green.
- Live: rail renders next-best-action + cells; sections collapse; action history
  shows the merged stream and filters correctly (Orders → 5 of 7 events); 0
  console errors.
