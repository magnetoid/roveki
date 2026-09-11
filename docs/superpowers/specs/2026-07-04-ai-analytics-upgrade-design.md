# AI Analytics Upgrade — Design & Strategy

**Date:** 2026-07-04
**Author:** Roveki 360 engineering (research + design spec)
**Audience:** Product owner (non-ML) — for review and greenlight
**Status:** Proposal. No application code has been changed to produce this document.

---

## 1. Executive summary

Roveki 360 already computes a deep, correct analytics foundation — RFM, lifecycle, replenishment cadence, cohorts and market-basket affinity — but it presents almost all of it as static charts. The next leap is not more charts; it is **intelligence on top of the numbers we already trust**: a churn-risk probability instead of a coarse "At-Risk" label, a *predictive* customer lifetime value instead of a copy of past spend, a revenue forecast, automatic "what changed and why" commentary beside every chart, plain-English answers to "ask your data", and the cross-sell recommendations we already calculate but barely surface.

The guiding principle is strict: **every number is computed deterministically in SQL; the LLM only explains, narrates and prioritises — it never invents a figure.** AI proposes; a human approves anything that writes or sends. WooCommerce stays read-only. We keep the ex-VAT (customer spend) vs inc-VAT (revenue) distinction the app is already careful about. Delivered in four phases, this turns a reporting tool into a decision assistant a non-technical owner can act on daily.

---

## 2. Where analytics stands today (grounded inventory)

### 2.1 The data model (from `src/db/schema.ts`)

| Table | Grain | What it holds | Populated by |
|---|---|---|---|
| `woo_orders` | order | status, `total` (**inc-VAT + shipping**), `date_created`, `email_normalized`, `created_via`, refunds, discounts | Woo sync (read-only source) |
| `woo_order_items` | line item | `product_id`, `quantity`, `total` (**ex-VAT** line total) | Woo sync |
| `woo_products` / `woo_categories` / `woo_product_categories` | product / category | catalogue + category mapping, `brand`, `sku` | Woo sync |
| `product_cost` | product | supplier `cost` for margin math | manual / import |
| `customer_metrics` | customer (email key) | the RFM/lifecycle brain — see below | `recompute.ts` |
| `customer_product_stats` | customer × product | per-product cadence, `median_interval_days`, `due_status`, `predicted_next_at` | `recompute.ts` |
| `product_replenishment` | product | buyers, repeat buyers, units, revenue (ex-VAT), `median/p25/p75_cycle_days`, `intervals_count` | `recompute.ts` |
| `category_replenishment` | category | same, per category | `recompute.ts` |
| `cohort_retention` | first-order month | cohort size, revenue, repeat30/60/90/180 | `recompute.ts` |
| `product_affinity` | product A → B | **market-basket**: `pair_count`, `support`, `confidence`, `lift` | `recompute.ts` |
| `customer_ai_summary` | customer | cached AI summary + next-best-action | `ai-summary.ts` |
| `sync_runs` | run | job status/stats for sync + recompute | sync / recompute |

`customer_metrics` already carries: `clv`, `r_score/f_score/m_score`, `rfm_score`, `rfm_segment`, `lifecycle_stage`, `frequency_band`, `health_score`, `health_status`, `predicted_next_order_at`, `days_until_due`, `reorder_status`, `median_interpurchase_days`, `avg_interpurchase_days`, `recency_days`, `tenure_days`, `frequency365`, `cohort_month`, `aov`, `total_spent` (**ex-VAT**), `paid_orders_count`.

### 2.2 Precomputed vs live-derived

- **Precomputed (batch)** — `src/lib/analytics/recompute.ts` truncates and rebuilds the six analytics tables on demand or on schedule. It runs a set of SQL CTEs: `baseMetricsSql` (RFM via `NTILE(5)`, spend, cadence via `PERCENTILE_CONT`), a JS `labelPass` (segments, lifecycle, health, predicted next order), per-product/category replenishment, cohorts, and `affinitySql` (support/confidence/lift, pairs with `pair_count >= 3`).
- **Live-derived (per request)** — `src/lib/analytics/deepdive.ts` (retention cohorts, acquisition, cadence & AOV histograms, product leaderboard, brand performance, profitability, top customers, region, RFM grid), `src/lib/analytics/pulse.ts` (KPI cards with sparklines + **current-vs-prior-window deltas**, revenue/orders trend, new-vs-returning, order-status & channel mixes, risk snapshot, activity feed), `src/lib/analytics/queries.ts` (distributions, spend percentiles, cohort lists), `src/lib/analytics/insights.ts` (monthly revenue, pipeline-by-stage, customer-type mix).

### 2.3 Surfaces today

- **Overview** (`src/app/page.tsx`) — "Store Pulse": KPI sparklines with period deltas, revenue/orders trend, new-vs-returning, status/channel donuts, a risk strip (due-for-reorder, at-risk VIP), Omnisend push log, activity feed.
- **Analytics** (`src/app/analytics/page.tsx`) — all-time deep dive: cohort heatmap, acquisition, cadence/AOV histograms, product leaderboard (with margin), brand performance, pipeline funnel, top customers, region, RFM grid. Plus `analytics/sales` and `analytics/website` sub-pages.
- Every chart already ships a **plain-English "How to use:" description** — a real asset to build on.

### 2.4 Existing AI plumbing (the parts we reuse)

- `aiComplete(prompt, system, { maxTokens })` in `src/lib/crm/ai-summary.ts` — the generic completion helper. Routes through the **Vercel AI Gateway** (default model `google/gemini-2.5-flash`, provider-qualified ids, resolved by `resolveGatewayModel`; **no Anthropic key required**), with an Anthropic-direct fallback. **Gotcha:** `maxOutputTokens` defaults to 500 — JSON responses get truncated unless bumped (already a known trap, see the "call AI insights" memory).
- `generateSummary()` — grounded customer summary + next-best-action, cached in `customer_ai_summary`; `draftMessage()` / `transformMessage()` — brand-voiced copy via `brandContext()`.
- `src/lib/crm/agent.ts` — the copilot: **read-only tools execute immediately; `propose_*` tools queue writes for one-click human approval**. This is the pattern for anything that writes or sends.
- `src/lib/brand.ts` — `brandContext()` injects the brand's voice/guardrails into every AI copy surface.

### 2.5 What is already half-built and underused

1. **Market-basket exists but is barely surfaced.** `product_affinity` (support/confidence/lift) is computed every recompute and shown as "Often bought together" on the product page (`product-profile.ts`) and as a per-customer cross-sell list on the customer profile (`customer-profile.ts`, "high-lift partners they haven't bought"). It is **not** aggregated into a store-wide cross-sell opportunity board, **not** turned into an action queue, and **never narrated by AI**. The hardest part (the math) is done.
2. **`clv` is not predictive.** In `recompute.ts` `labelPass`, `clv` is set to `total_spent` — a *copy of historical ex-VAT spend*, not a forward-looking value. The column, index and UI wiring already exist; only the model behind it is missing.
3. **`health_score` is a sound heuristic, not a probability.** `baseHealth()` maps `(R+F+M)/15 → 0–100` minus an overdue penalty, with engagement adjustments. Useful, but it is a static composite, not a calibrated churn/retention probability.
4. **`predicted_next_order_at` is a point estimate with no confidence.** `predictNextOrder()` = last order + median interval. No uncertainty band, no "how likely / how overdue" probability.
5. **Analytics pages have zero AI narration.** Charts explain *how to use them* generically but never say *what actually happened this period or why*. The current-vs-prior deltas Pulse already computes are the perfect fuel for auto-commentary.
6. **Lifecycle is a hard bucket.** "At-Risk" is a recency threshold (`atRiskDays`), not a graded probability, so we can't rank "who is most likely to churn *and* worth the most".

---

## 3. Gap analysis

| Capability | Best-in-class does (2025–26) | Roveki today | Gap |
|---|---|---|---|
| **Predictive CLV** | Forecast 6–24 month value per customer (BG/NBD + Gamma-Gamma, or ML) [1][2] | `clv` = copy of past spend | No forward value; can't rank future worth |
| **Churn / at-risk probability** | Continuous P(active)/P(churn) per account [3][4] | Hard "At-Risk" bucket + heuristic health | No calibrated probability, no ranking |
| **Revenue & demand forecast** | Time-series forecast w/ seasonality + bands (Prophet/ETS) [5][6] | Trend charts of history only | No forward projection, no restock signal |
| **KPI anomaly detection** | Auto-flag spikes/drops, correlate causes [7][8] | Manual eyeballing of sparklines | No alerts, no "this is unusual" |
| **Ask-your-data (NL query)** | Natural-language → governed query + answer [9][10] | Copilot answers fixed CRM lookups only | Can't ask arbitrary analytics questions |
| **Narrative "what changed & why"** | Auto executive summary + root-cause ranking [7][11] | Static "how to use" copy | No dynamic commentary on *this* period |
| **Cross-sell / next-best-action** | Recommend from basket affinity, queue actions [12][13] | Affinity shown on 2 detail pages | Not aggregated, no action queue, not narrated |
| **Smart segmentation** | Predictive & auto-discovered micro-segments [14] | Manual RFM/lifecycle rules | No CLV/churn-based or AI-suggested segments |

---

## 4. Feature roadmap

Each feature states: what it is & user value · where it appears · data it needs · compute approach & why · effort (S/M/L) · risks & guardrails.

> **Cross-cutting guardrails (apply to every feature below):**
> - **Numbers are computed in SQL; the LLM only narrates.** The prompt is handed a JSON block of already-computed figures and told, verbatim, to use *only* those facts and never invent orders, products, dates or figures — the exact discipline `buildContext()`/`SYSTEM` already enforce in `ai-summary.ts`.
> - **AI proposes, humans approve** for anything that writes or sends — reuse the `propose_*` pattern in `agent.ts`.
> - **WooCommerce is read-only** — we only read `woo_*`; all new columns live on our own tables.
> - **VAT consistency** — revenue framing stays **inc-VAT** (order `total`, matching Overview/Woo/Omnisend); customer/product spend and CLV stay **ex-VAT** (line-item totals). Every new figure is labelled with its basis.
> - **Gateway model discipline** — all AI calls go through `aiComplete()` / the gateway with a provider-qualified id (default `google/gemini-2.5-flash`); JSON calls **must** raise `maxTokens` above the 500 default.

---

### 4.1 Predictive CLV (`clv` becomes forward-looking) — **priority**

**What & value.** Replace the "clv = past spend" copy with a genuine forecast of each customer's **expected ex-VAT value over the next 12 months** (and expected margin, if `product_cost` is present). Lets the owner rank accounts by *future* worth, not just history — the single biggest lever for where reps spend time.

**Where it appears.** The existing `clv` column on Contacts (already sortable via `SORT_COLUMNS.clv`), the customer profile header, a new "Predicted value" band on Analytics, and as an input to smarter segments (§4.8). Show **predicted CLV, historical spend, and the assumptions** side by side (transparency).

**Data.** `customer_metrics` (`paid_orders_count`, `frequency365`, `recency_days`, `tenure_days`, `median_interpurchase_days`, `aov`, `total_spent`), optionally `product_cost` via `customer_product_stats` for margin.

**Compute approach & why — SQL heuristic first, statistical model optional later.**
- **Phase-2 heuristic (recommended start):** compute, in the recompute job, `expected_orders_12m = clamp(365 / median_interpurchase_days) × P(active)` then `predicted_clv = expected_orders_12m × aov × survival_discount`. `P(active)` comes from the churn model in §4.2 (recency vs the customer's own cadence). This is deterministic, explainable ("we expect ~4 more orders at ~£320 each, discounted for lapse risk"), and needs **no Python** — it fits our PGlite/Neon + TypeScript stack. Research shows heuristic/probabilistic CLV captures most of the value for steady repeat-purchase books; ML mainly adds lift when rich contextual features exist [1][2].
- **Phase-4 upgrade (optional):** a proper **BG/NBD + Gamma-Gamma** fit (expected transactions × expected monetary value) run as an offline batch and written back to `clv` [1][2]. BG/NBD needs only RFM-style inputs we already have; the trade-off is it requires a statistical runtime (e.g. a scheduled Python job or a JS port) outside the current stack.
- **LLM role:** none in the number. It only *narrates* CLV in summaries ("high future value, protect this account").

**Effort.** Heuristic **M**; BG/NBD upgrade **L**.

**Risks & guardrails.** Never present a heuristic estimate as a precise promise — label it "estimated 12-month value" with the assumption shown. Keep it **ex-VAT** and consistent with `total_spent`. Store as a new column (e.g. `predicted_clv`) rather than overwriting the raw `clv` copy until validated, so we can A/B the two.

---

### 4.2 Churn / at-risk probability — **priority**

**What & value.** A continuous **0–100% "likely to lapse" score** per customer, replacing (or augmenting) the hard `lifecycle_stage = 'At-Risk'` bucket. Combined with CLV it answers the money question: *"who is both most likely to churn and most valuable to save?"*

**Where it appears.** Customer profile and Contacts (new sortable column), the Overview risk strip ("At-risk VIP" becomes a ranked, probability-weighted list), and a "save list" that feeds approve-to-send outreach (§4.7).

**Data.** `customer_metrics.recency_days`, `median_interpurchase_days`, `frequency365`, `paid_orders_count`, `tenure_days`; engagement from Omnisend (already used in `engagementHealthAdjustment`).

**Compute approach & why — SQL survival heuristic first, model later.**
- **Phase-2 heuristic:** in a non-contractual B2B/retail setting there is no "cancel" event, so churn = *"has stopped buying"* and must be inferred from recency against the customer's own rhythm [3][4]. Compute `overdue_ratio = recency_days / median_interpurchase_days` and map through a decay, e.g. `P(active) = exp(-k × max(0, overdue_ratio − 1))`, tuned so "1 cycle overdue" ≈ mild risk and "3+ cycles" ≈ high risk. Deterministic, explainable, SQL-only.
- **Phase-4 upgrade:** the **BG/NBD P(alive)** probability (the model's native output) or a logistic classifier on invoice-derived features — both well-established for B2B non-contractual churn [3][4]. Same runtime trade-off as §4.1.
- **LLM role:** narrates the *reason* ("42 days since last order vs a 30-day cadence, and email engagement has gone quiet") — pulling only from the computed fields.

**Effort.** Heuristic **M**; model upgrade **L**.

**Risks & guardrails.** Calibrate against actuals before trusting it (does "80% churn risk" actually lapse ~80% of the time?). Show the drivers, not just the score. Don't auto-send save offers — queue them for approval (§4.7).

---

### 4.3 Revenue & demand forecasting

**What & value.** Project **next 4–13 weeks of revenue and orders** with a plausible range, and per-product **units-demand** to flag likely stockouts / reorder timing. Turns the existing history-only trend charts into a forward view for cash-flow and purchasing decisions.

**Where it appears.** A "Forecast" band on the Overview revenue/orders trend (dashed projection + shaded band continuing the existing `LineChart`), and a per-product demand line on the product page (extending `product-profile.ts` trend).

**Data.** `woo_orders` (weekly revenue/orders — already bucketed in `pulse.ts`), `woo_order_items` + `product_replenishment` for per-product demand and cadence.

**Compute approach & why — deterministic time-series, NOT the LLM.**
- Use a **lightweight statistical forecast** computed in the recompute/report job: seasonal-naïve + trend as a baseline, or a small **Holt-Winters / exponential-smoothing (ETS)** implementation for level+trend+weekly seasonality. Research is explicit that classical methods (Prophet/ETS/SARIMA) **beat LLMs on numeric forecasting**, especially with seasonality (Prophet RMSE 231 vs LLM 246 in one head-to-head) [5][6]. ETS is lightweight and portable to TypeScript — no Python needed for the baseline. Prophet-grade quality, if wanted, is a Phase-4 offline job [15].
- **LLM role:** narrates the forecast in words ("revenue is trending ~8% above the prior 4 weeks; at this pace you'll clear ~£X by month-end") and flags demand risks — never produces the numbers.

**Effort.** ETS baseline **M**; Prophet-grade offline job **L**.

**Risks & guardrails.** Always show the uncertainty band and the horizon; never a single confident number. Label revenue **inc-VAT** (Overview basis). Small/sparse products get "insufficient history" instead of a fabricated line (respect `intervals_count`). Forecasts are directional guidance, stated as such.

---

### 4.4 KPI anomaly detection — **priority (quick win)**

**What & value.** Automatically flag when a KPI moves unusually — a revenue drop, an AOV spike, refunds creeping up — and say so in plain English, so the owner doesn't have to stare at sparklines. This is the highest ROI-per-effort item because the inputs already exist.

**Where it appears.** Inline badges on the Overview KPI cards ("⚠ unusually low vs the last 12 weeks") and a small "Things to look at" panel at the top of Overview.

**Data.** The weekly series `pulse.ts` already computes (revenue, orders, AOV), plus refunds/discounts from `deepdive.profitabilityTotals`, and status/channel mixes.

**Compute approach & why — statistical, computed deterministically.**
- Compute a **robust anomaly flag in SQL/JS**: rolling median + **MAD (median absolute deviation)** or z-score over the trailing N weeks; flag points beyond ±k·MAD. Robust stats avoid the "one big order breaks the mean" problem (the app already prefers medians everywhere). This is the standard approach behind KPI-monitoring tools [7][8].
- **LLM role:** a **single `aiComplete()` call** turns the flagged deltas into a sentence and a *hypothesis* ("orders held steady but AOV fell 18% — likely a shift toward smaller baskets or a discount"), grounded only in the computed movers. It explains; it does not detect or quantify.

**Effort.** **S–M** (detection is a small stats function; narration is one grounded call).

**Risks & guardrails.** Distinguish "unusual" from "bad" (a spike can be good) — describe direction and possible cause, don't alarm. Require a minimum history before flagging. The hypothesis is explicitly labelled a hypothesis, with the numbers shown beside it.

---

### 4.5 Ask-your-data (natural-language query)

**What & value.** Let the owner type "which brands grew fastest last quarter?" or "show clinics in Scotland overdue for reorder" and get a real answer from live data — no SQL, no filters to learn.

**Where it appears.** Extend the existing copilot (`agent.ts`) with analytics reach, and/or a search box on Analytics.

**Data.** A **curated semantic layer** over the analytics tables — a small set of safe, named views/metrics (revenue, orders, AOV, CLV, churn risk, cohort retention, product/brand performance, segment counts) with agreed dimensions (period, brand, category, region, segment).

**Compute approach & why — semantic layer + tools, NOT raw text-to-SQL.**
- The strong 2025–26 finding: **raw text-to-SQL is "flexible but fragile"** — the model joins wrong, misreads columns, and returns confident-but-wrong answers with no guardrail; a **semantic layer** (curated metrics/dimensions) improves accuracy and cuts hallucination by ~17–23 points [9][10][16]. So: use the **LLM only to map the question to a curated tool call / metric+filter**, and let deterministic SQL do the maths — exactly the tool-calling pattern `agent.ts` already uses (typed Zod tools, `execute()` runs vetted parameterised SQL).
- Start by adding **analytics read tools** (e.g. `query_revenue({period, groupBy})`, `top_products({metric, period})`, `segment_counts({...})`) rather than an open SQL box. A guarded free-form `SELECT` (read-only role, DML-blocked, `LIMIT`, statement timeout, project-scoped) can come later once the curated set proves the UX.
- **LLM role:** intent → tool + parameters, then narrate the returned rows. Numbers come from SQL.

**Effort.** Curated-tools version **M**; guarded free-SQL **L**.

**Risks & guardrails.** **Read-only, no DML** (block insert/update/delete/drop/alter/truncate) [9]; enforce `LIMIT`, timeouts and project scope; never expose private mailbox bodies (mirror `visibleMailboxSql`). If a question can't be answered from the curated layer, say so rather than guess. Every answer shows the figures it used.

---

### 4.6 Auto-narrative "what changed & why" — **priority (quick win)**

**What & value.** A short, dynamic **executive summary** at the top of Overview and Analytics: *"Revenue is up 12% on the prior 90 days, driven mainly by [Brand X] (+£4.2k) and more returning customers; refunds ticked up to 3.1% — worth a look."* Plus per-chart AI commentary beside the static "how to use" copy.

**Where it appears.** A summary card at the top of Overview and Analytics; an optional "Explain" affordance on each chart.

**Data.** Everything Pulse/Deepdive already computes — crucially the **current-vs-prior-window deltas** and top movers (decompose the period change by brand, product, segment, channel in SQL).

**Compute approach & why — decompose in SQL, narrate in one LLM call.**
- Compute the deltas and rank the **top contributors** deterministically (period vs prior, biggest ± movers by dimension). Hand that JSON to a **single grounded `aiComplete()` call** that writes the narrative — the "not just *what* changed but *why*, with ranked contributing factors" pattern that distinguishes leading platforms [7][11]. The decomposition (which the model *cannot* reliably do itself) is done in SQL; the model only phrases it.
- Cache the narrative per period so it's cheap; regenerate on recompute or period change.

**Effort.** **S–M** (delta decomposition is straightforward SQL; one grounded call, `maxTokens` raised).

**Risks & guardrails.** The model receives *only* the computed movers and is instructed to use only those — no invented causes beyond what the data supports (frame causes as "associated with", not proven). Keep VAT basis explicit. Brand-voiced via `brandContext()`. Fall back to a templated sentence if AI is unconfigured (the app's standard rules-fallback pattern).

---

### 4.7 Surface market-basket cross-sell + next-best-action queue — **priority (quick win, data already exists)**

**What & value.** Turn the already-computed `product_affinity` into money: a **store-wide cross-sell opportunity board** ("customers who buy A rarely buy high-lift partner B — £X of latent revenue") and a **per-account NBA queue** (each customer's top unbought high-lift product, with an AI-drafted, approve-to-send nudge). The customer profile already lists these partners; this aggregates and actions them.

**Where it appears.** A new "Cross-sell opportunities" section on Analytics; the NBA on each customer profile (extends existing `crossSell`); actions flow into the approve-to-send queue.

**Data.** `product_affinity` (support/confidence/lift), `customer_product_stats` (what they've bought), `product_replenishment`/`product_cost` (value & margin of the recommendation).

**Compute approach & why — SQL for the recommendation, LLM only for the copy.**
- Rank opportunities in SQL by **lift × reach × recommended-product value**, using the standard association-rule metrics (support = how common, confidence = reliability, lift = strength vs chance) the table already stores [12][13]. This is a deterministic recommendation, not a black box.
- **LLM role:** draft the outreach message (brand-voiced, `draftMessage()` already exists), queued for approval — never auto-sent.

**Effort.** **S–M** (mostly aggregation + wiring; message drafting exists).

**Risks & guardrails.** Filter to statistically meaningful pairs (the `pair_count >= 3` floor already applied; consider a minimum lift/confidence). **Approve-to-send only.** Respect consent/Omnisend subscription status before suggesting outreach (the app already gates on this). Show the lift/basis so the rep trusts the suggestion.

---

### 4.8 Smarter segmentation

**What & value.** Move beyond hand-drawn RFM rules to **predictive and AI-suggested segments** — "High future value, rising churn risk", "Second-order nurture", auto-discovered micro-segments — and a natural-language segment builder ("clinics in the North that bought Brand X but not Brand Y").

**Where it appears.** The existing Segments area; new predictive segments appear alongside the current RFM/lifecycle ones.

**Data.** `customer_metrics` enriched with the new `predicted_clv` and churn probability (§4.1/§4.2), plus `product_affinity` for cross-sell segments.

**Compute approach & why — rules on new predictive fields; LLM assists authoring.**
- Most value comes free once CLV and churn probability exist: they're just **new filter dimensions** in the existing segment engine (deterministic). Add a handful of high-value predictive templates.
- **LLM role (optional):** translate a natural-language segment description into the app's `SegmentCriteria` JSON — a **proposal the user reviews and saves** (approve-to-write), consistent with the semantic-layer approach in §4.5. Auto-discovery (clustering) is a Phase-4 stretch.

**Effort.** Predictive templates **S**; NL segment builder **M**; auto-discovery **L**.

**Risks & guardrails.** Predictive segments inherit the CLV/churn caveats (label as estimates). NL-authored criteria are always shown as editable JSON before saving. Keep push-to-Omnisend behind the existing consent/subscription gates.

---

### 4.9 Chart-level "explain & drill-down" (UX connective tissue)

**What & value.** Beside each chart's static "how to use" text, an on-demand AI reading of *this* chart's current data, plus click-to-drill (a cohort cell → the customers in it). Makes every chart feel powerful and self-explaining.

**Where it appears.** Every Analytics/Overview card.

**Data.** The data already feeding each chart.

**Compute approach.** Reuse §4.6's grounded-narration pattern per chart (single `aiComplete()` call over the chart's computed series). Drill-downs are deterministic links into existing list views.

**Effort.** **M** (repeatable component once §4.6 exists).

**Risks & guardrails.** Same grounding discipline; keep it opt-in (a button) so pages stay fast and cheap.

---

## 5. Phasing

**Phase 1 — Quick wins (narrate & surface what we already compute).**
*Rationale:* highest value-per-effort, near-zero model risk, reuses existing precompute and the grounded single-call pattern. Ships visible AI within days, builds trust for the deeper phases.
- 4.6 Auto-narrative "what changed & why" (Overview + Analytics summaries)
- 4.4 KPI anomaly detection (robust-stats flags + one-line hypotheses)
- 4.7 Surface market-basket cross-sell + NBA queue (approve-to-send)
- 4.9 Chart-level "explain" (starter set of charts)

**Phase 2 — Foundational predictive layer (make the brain forward-looking).**
*Rationale:* introduces genuinely predictive fields via **SQL heuristics** in the recompute job — no new runtime, fully explainable — and unlocks Phase 3.
- 4.1 Predictive CLV (heuristic → new `predicted_clv` column)
- 4.2 Churn / at-risk probability (survival heuristic → new column)
- Upgrade `health_score` and `predicted_next_order_at` to carry confidence, feeding the above

**Phase 3 — Interactive & forecasting.**
*Rationale:* higher-touch UX and a deterministic time-series capability; depends on the predictive fields from Phase 2 and the curated metrics from Phase 1.
- 4.3 Revenue & demand forecasting (ETS/Holt-Winters baseline)
- 4.5 Ask-your-data (curated semantic-layer tools on the copilot)
- 4.8 Smarter segmentation (predictive templates + NL builder)

**Phase 4 — Advanced / real statistical models (optional, if the value is proven).**
*Rationale:* only worth the added runtime once Phases 1–3 show demand.
- Proper **BG/NBD + Gamma-Gamma** CLV and **P(alive)** churn (offline batch) [1][2][3]
- **Prophet-grade** forecasting job [15]
- Agentic scheduled insight digests / anomaly root-cause agent [7][11]
- Auto-discovered micro-segments (clustering)

---

## 6. Design & UX principles ("very nice, detailed, explained, powerful")

1. **Every chart explains what, why and how to use it — keep doing this.** The existing "How to use:" descriptions are a differentiator; extend the pattern to every new surface.
2. **AI commentary sits *beside* the chart, never replaces it.** The number is the truth; the narrative is the guide. Layout: chart on the left/top, a short AI reading adjacent, clearly labelled as AI-generated.
3. **Show the math (trust & transparency).** Every predicted figure shows its basis and assumptions ("estimated 12-month value = ~4 expected orders × £320 AOV × lapse discount"). Anomaly flags show the threshold; forecasts show the band; cross-sell shows the lift. This is the antidote to the #1 risk with AI analytics — quiet hallucination [16].
4. **Drill-down everywhere.** A headline number or cohort cell is a doorway to the underlying customers/orders, not a dead end.
5. **Estimates look like estimates.** Predictions are labelled and banded; hypotheses are labelled as hypotheses ("likely", "associated with"), never stated as proven cause.
6. **AI proposes, human disposes.** Anything that writes a note/task/tag or sends a message is queued for one-click approval — no autonomous outreach. No dark patterns: no fake urgency, no invented scarcity, no pressure copy (the brand `guardrails` field already lets the owner forbid claims/discounts).
7. **Consistent money semantics on screen.** Revenue = inc-VAT; customer/product spend & CLV = ex-VAT; every figure carries its basis so the two are never conflated.
8. **Graceful fallback.** If AI is unconfigured or the gateway is down, every feature degrades to its deterministic core (the numbers still render; only the narration is absent) — the app's established rules-fallback discipline.

---

## 7. Open questions / decisions for the owner

1. **How predictive do we go, and when?** Recommendation: ship the **SQL heuristic** CLV and churn in Phase 2 (explainable, no new infra) and only invest in a real **BG/NBD/Gamma-Gamma** model (Phase 4) if the heuristics prove directionally right but not sharp enough. A proper model needs a statistical runtime (a scheduled Python job or a vetted JS port) that the current Next.js/PGlite/Neon stack doesn't have — **do you want that infra, or is "good and explainable" enough?**
2. **`predicted_clv`: new column or overwrite the existing `clv` copy?** Recommendation: **new column**, run both in parallel until the estimate is validated against actual repeat behaviour, then switch the UI. Decision affects Contacts sorting and any exports.
3. **Ask-your-data scope: curated metrics only, or eventually free-form SQL?** Recommendation: **curated semantic-layer tools first** (accurate, safe), free-form guarded `SELECT` only if users keep hitting its edges. Free-form raises real governance work (read-only role, DML blocking, timeouts, PII/mailbox scoping). **How much analytical freedom vs safety do you want?**
4. **Anomaly & insight cadence: on-page only, or push?** Should "things to look at" and the daily/weekly narrative also arrive by email/Telegram (the app has both channels), or stay in-app to avoid alert fatigue? This decides whether we build a scheduled digest now or later.
5. **Cross-sell outreach: how automated?** Recommendation: **approve-to-send only**, respecting Omnisend consent. Confirm we never want autonomous sends — and whether cross-sell nudges should route through Omnisend flows vs one-off drafted messages.

---

## Sources

1. [PyMC-Marketing: advanced CLV/LTV forecasting (BG/NBD + Gamma-Gamma)](https://medium.com/data-science/pymc-marketing-the-key-to-advanced-clv-customer-lifetime-value-forecasting-bc0730973c0a)
2. [A data-driven approach to CLV prediction using probability and machine learning models — ScienceDirect](https://www.sciencedirect.com/science/article/pii/S2772662225000578)
3. [Customer Churn Prediction in B2B Non-Contractual Business Settings Using Invoice Data — MDPI](https://www.mdpi.com/2076-3417/12/10/5001)
4. [A Simplified and Numerically Stable Approach to the BG/NBD Churn Prediction Model — arXiv](https://arxiv.org/html/2502.12912v1)
5. [Time Series Forecasting with LLMs: understanding & enhancing model capabilities (Prophet vs LLM) — arXiv](https://arxiv.org/pdf/2402.10835)
6. [Time Series Sales Forecasting: models, examples, best practices — forecastio](https://forecastio.ai/blog/time-series-forecasting)
7. [Best AI Analytics Platforms 2026 — automated deep insights / root-cause narrative — Tellius](https://www.tellius.com/resources/blog/best-ai-analytics-platforms-in-2026-12-tools-compared-by-capability-governance-and-depth-of-insight)
8. [KPI Monitoring with AI anomaly detection — Anodot](https://www.anodot.com/blog/kpi-monitoring-with-ai/)
9. [Semantic Layer vs. Text-to-SQL: 2026 benchmark & guardrails — dbt Developer Blog](https://docs.getdbt.com/blog/semantic-layer-vs-text-to-sql-2026)
10. [Natural Language to SQL: the complete 2026 guide — BlazeSQL](https://www.blazesql.com/blog/natural-language-to-sql)
11. [What is Agentic Analytics? — Databricks](https://www.databricks.com/blog/what-is-agentic-analytics)
12. [Market Basket Analysis: a step-by-step guide (support/confidence/lift, cross-sell) — Affinsy](https://www.affinsy.com/blog/market-basket-analysis-example)
13. [The E-Commerce Growth Playbook: how market basket analysis unlocks hidden revenue — ApusNest](https://www.apusnest.com/blog/market-basket-analysis-ecommerce-growth)
14. [Shopify + Klaviyo: unified commerce & CRM powered by AI (predictive CLV, audiences) — Shopify](https://www.shopify.com/partners/blog/shopify-klaviyo-crm)
15. [Prophet as a Reproducible Forecasting Framework — arXiv](https://arxiv.org/html/2601.05929v2)
16. [Semantic Layers for Reliable LLM-Powered Analytics: accuracy & hallucination benchmark — arXiv](https://arxiv.org/pdf/2604.25149)
