# Design: Pulse vs. Deep-dive — differentiating Overview & Analytics Dashboard

**Date:** 2026-06-25
**Status:** Approved (design); pending spec review
**Area:** Analytics UI (`/` Overview, `/analytics` Dashboard)

## Problem

The Overview page (`/`) and the new Analytics Dashboard (`/analytics`) currently
show near-identical content: both lead with the same KPIs (revenue ex-VAT, AOV,
customers, repeat rate, due-for-reorder) and both render lifecycle + RFM
distributions. The app holds far richer data (orders with channel/payment/
discount/refund detail, product margin & cadence, cross-sell affinity, deals,
segments, messages, cohorts) that is not surfaced, and only a few chart types
(bar list, donut, area) are in use.

## Goal

Give each page a distinct identity and a distinct, comprehensive set of data
and chart types, so they complement rather than duplicate each other.

- **Overview → "Store Pulse":** a daily, at-a-glance operational snapshot —
  what's happening now, with trends, status and live activity.
- **Analytics Dashboard → "Intelligence Workspace":** an exploratory analytics
  surface — cohorts, distributions, leaderboards and profitability, period-filterable.

Decisions (confirmed): split axis = **Pulse vs. Deep-dive**; scope =
**comprehensive** (8–12 widgets per page, full new-chart set).

## New chart toolkit (vendored under `src/components/tremor/` + `src/components/analytics/`)

All Recharts-based where a true chart is needed; all theme-aware; all with a
graceful empty state. No new npm dependency (recharts ^3.8 already present; no map lib).

| Component | File | Type | Notes |
|---|---|---|---|
| `SparkKpi` | `tremor/spark-kpi.tsx` | StatCard + mini sparkline + Δ% vs prior period | client (Recharts sparkline) |
| `LineChart` | `tremor/line-chart.tsx` | multi-series line | client; accepts N series + valueFormatter |
| `CohortHeatmap` | `tremor/cohort-heatmap.tsx` | grid of cells, color = retention % | server-renderable (CSS grid, no Recharts) |
| `FunnelChart` | `tremor/funnel-chart.tsx` | horizontal funnel | server-renderable (CSS bars) |
| `Histogram` | `tremor/histogram.tsx` | binned vertical bars | server-renderable (CSS bars) |
| `LeaderboardTable` | `tremor/leaderboard-table.tsx` | ranked rows + inline metric bar | server-renderable |
| `ActivityFeed` | `analytics/activity-feed.tsx` | timeline list | server-renderable |

Reused as-is: `StatCard`, `BarList`, `DonutChart`, `AreaChart`.

## Store Pulse (`/` Overview) — widgets

1. **Sparkline KPI row** (`SparkKpi` ×6): Revenue 30d, Orders 30d, New customers 30d,
   AOV 30d, Due-for-reorder, Tasks due today — each with a mini trend + Δ% vs the prior 30d.
2. **Revenue & orders trend** (`LineChart`, 2 series, last 90 days, weekly buckets).
3. **New vs returning customers** (`LineChart`, 2 series, last 12 weeks).
4. **Order status mix** (`DonutChart`) — counts by `woo_orders.status`.
5. **Sales-channel mix** (`DonutChart`) — counts by `woo_orders.createdVia` (website / phone / manual / rep).
6. **Segment & Omnisend push activity** — recent `omnisend_push_log` rows + segment sizes.
7. **Sync & risk health** — last sync run; due-reorder count; at-risk VIP count.
8. **Live activity feed** (`ActivityFeed`) — store-wide recent orders, notes, tasks, messages.

## Intelligence Workspace (`/analytics` Dashboard) — widgets

0. **Period selector** — `?days=30|90|365` (default 90) via searchParams, drives time-bounded queries.
1. **Cohort retention heatmap** (`CohortHeatmap`) — monthly acquisition cohorts × months-since-first-order, retention %.
2. **Customer acquisition over time** (`AreaChart`/`LineChart`) — new customers per month (by first-order month).
3. **Reorder-cadence histogram** (`Histogram`) — distribution of `product_replenishment.medianCycleDays`.
4. **AOV distribution histogram** (`Histogram`) — distribution of `customer_metrics.aov`.
5. **Product leaderboard** (`LeaderboardTable`) — top products: units, revenue, margin (via `product_cost`), repeat rate.
6. **Brand performance** (`BarList`) — revenue + units by brand.
7. **Pipeline funnel** (`FunnelChart`) — deals by stage (reuses `pipelineByStage`).
8. **Profitability strip** (`StatCard` ×3-4) — discounts (coupons), refunds, net revenue.
9. **Top customers leaderboard** (`LeaderboardTable`) — by total spend (ex-VAT).
10. **Geography** (`BarList`) — customers by region (`customer_contact.country`/`state`).
11. **RFM grid** (`CohortHeatmap` reused as a grid) — Recency × Frequency cells, color = count.

## Data layer

Two new query modules (keep page files thin; queries testable in isolation):

- `src/lib/analytics/pulse.ts` — `revenueOrdersTrend(days)`, `newVsReturning(weeks)`,
  `orderStatusMix()`, `salesChannelMix()`, `pulseKpis()` (each KPI w/ current + prior + sparkline series),
  `pushActivity()`, `riskHealth()`, `storeActivityFeed(limit)`.
- `src/lib/analytics/deepdive.ts` — `retentionCohorts()`, `acquisitionByMonth()`,
  `cadenceHistogram()`, `aovHistogram()`, `productLeaderboard()`, `brandPerformance()`,
  `profitabilityTotals()`, `topCustomers()`, `regionBreakdown()`, `rfmGrid()`.
  (`pipelineByStage` already in `insights.ts`.)

Raw SQL via `getClient().query` (mirrors `customer-profile.ts`) for the heavier
aggregations (cohorts, histograms, trend buckets); Drizzle for simple ones.

Time bucketing uses `date_trunc`; paid-order filter uses
`defaultAnalyticsConfig.paidStatuses`.

## Page changes

- `src/app/page.tsx` — replace the duplicated lifecycle/RFM/spend section with the
  Store-Pulse widget set; keep the getting-started empty state.
- `src/app/analytics/page.tsx` — replace current content with the Intelligence
  Workspace; add the period selector (small client component reading/writing `?days`).
- Sidebar labels (`app-sidebar.tsx`) may be retitled for clarity (Overview / Dashboard
  stay, descriptions differ) — optional, low priority.

## Error handling

Every widget renders a graceful empty state ("No data yet.") when its query returns
nothing — the store may be freshly synced or a segment may be empty. No widget throws;
a failed query degrades to its empty state. Period selector clamps to {30,90,365}.

## Out of scope (YAGNI)

- No geographic **map** (region bar list instead) — avoids a new dependency.
- No real-time / websockets — pages are `force-dynamic` server renders.
- No lifecycle-**migration**-over-time (needs historical snapshots we don't store) —
  replaced by acquisition-over-time.
- No CSV export of these dashboards (existing per-list exports remain).
- No user-customizable widget layout.

## Implementation phases (for the plan)

1. **Toolkit:** build the 7 new components with mock/props-only data; verify render.
2. **Pulse data + page:** `pulse.ts` queries → rebuild `/`.
3. **Deep-dive data + page:** `deepdive.ts` queries + period selector → rebuild `/analytics`.
4. **Verify:** `tsc` + build + guard clean; render both pages against Neon; check empty states.
