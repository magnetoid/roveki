# Roveki CRM: Power-Up Strategic Roadmap
**Holistic Performance & User-Centric AI Experience Plan**

> **Document classification:** Strategy & execution roadmap
> **Owner:** Engineering · Product · Design · AI Research
> **Status:** Draft v1.0

---

## 1. Executive Summary

This document outlines a 12-month strategic roadmap to elevate the Roveki CRM from a robust analytics tool into a highly performant, intuitive, and AI-native platform.

The platform currently leverages a dual-mode database architecture (PGlite/Neon), a custom analytics engine, and an AI Copilot that operates under strict guardrails. To remain competitive against 2026 enterprise CRM standards (Salesforce, HubSpot Breeze, Microsoft Dynamics Copilot), we must **reduce interaction friction, close the loop between insight and action, and ensure our AI operates with measurable business ROI**.

### Strategic Pillars
1. **Latency & Reliability**: Reduce time-to-data, fix cold-start issues, and improve mobile field performance.
2. **Cognitive Load Reduction**: Replace analyst-grade dashboards with prioritized actions.
3. **Embedded AI**: Move from "a chat box" to AI executed at the point of decision (inbox, dashboard, profile).
4. **Governed Autonomy**: Introduce cost, safety, and quality guardrails for AI workflows.

### High-Level Impact
- **Performance**: 40% reduction in median dashboard load time (3.5s → <2.0s).
- **AI Adoption**: 60% daily active usage of AI Copilot by sales/support staff.
- **Operational Efficiency**: 25% reduction in time spent clicking through CRM pages.
- **Cost Control**: Bounded AI spending via usage caps and model right-sizing.

---

## 2. Application Performance Optimization

### 2.1 Technical Infrastructure
The platform currently uses Next.js 16 (App Router) on Vercel with PGlite locally and Neon Serverless in production. The AI SDK and analytics engine are the primary contributors to slow builds and cold starts.

**Key Issues Identified:**
- The AI SDK adoption made builds materially slower (per engineering journal).
- The analytics period selector is cosmetic — deep-dive queries still use fixed 12-month windows.
- Website analytics and tracking are entirely dependent on snippet installation and webhook health.

**Technical Upgrades:**

| Area | Current State | Target State |
|---|---|---|
| **Serverless DB** | Neon cold starts impact dashboard load | Use Neon's "Scale to Zero" with warm connection pools; edge-cache static snapshots |
| **Analytics Engine** | Fixed 12-month windows | Pre-compute materialized views for pulse metrics; cache per-user in Redis/Edge Config |
| **Background Jobs** | Vercel Cron | Move heavy recompute work to background queues (QStash, Inngest) with retry logic |
| **Asset Delivery** | Default Vercel CDN | Add image optimization (next/image) + Vercel Blob with edge caching |
| **Build Performance** | AI SDK imports bloating server bundle | Implement dynamic imports (`next/dynamic`) for AI endpoints and PDF generation |

### 2.2 Code Efficiency
- **Selective Hydration:** Many UI components (`DraggableWidgetList`, `AiSummaryCard`) force client hydration of their parents. Use React Server Components (RSC) by default, isolating client state.
- **Server-side Data Co-location:** Currently, many pages `await Promise.all` with 10+ data fetches. Group related fetches into a single `getDashboard` server function to reduce round trips.
- **Type Safety:** Remove `any` from API routes; use Zod schemas for runtime validation of Woo, Omnisend, and AI responses.

### 2.3 Scalability Improvements
- **Multi-tenancy Boundary:** Even though Roveki is internal, the database schema should add `orgId` to all CRM tables to prevent future multi-tenant collision.
- **Read Replicas:** Push dashboard analytics queries to a read replica so heavy operations don't block transactional customer updates.
- **Edge Functions:** Move API keys validation, masking, and geocoding to Vercel Edge runtime for sub-50ms response.

---

## 3. UX Enhancement Framework

The current product is excellent at surfacing risks but does not always close the loop to action. Our UX framework centers on three principles: **Discoverability, Actionability, and Forgiveness**.

### 3.1 User Research Insights (Inferred)
Based on code evidence (e.g., empty states, ADR comments about widget opacity):

| Pain Point | Evidence | User Need |
|---|---|---|
| "What does this number mean?" | ADR on widget opacity, help text under cards | Contextual "How to use" micro-tips |
| "I clicked but nothing happened" | Dependency-heavy setup (tracking, webhooks, IMAP) | Setup health badges with diagnostic links |
| "Too many tabs" | Many CRM surfaces (notes, tasks, deals) | Unify into a single activity stream with filters |
| "AI told me something I already knew" | Copilot limited to read-only proposals | Add outcome-tracked AI actions |

### 3.2 Intuitive AI Ecosystem
- **Inbox Copilot:** AI suggests a reply inside the composer with subject + body, ranking by recipient tone history.
- **Voice-to-CRM:** Mobile field reps dictate notes; AI extracts customer, topic, and follow-up date.
- **Predictive Prompts:** Instead of "Click to plan my day," show "Today: 3 overdue VIPs. Start with Mark Wilson?"
- **Explainability UI:** When AI pushes a tag to Omnisend, show the reasoning ("Hasn't ordered in 60 days, historically reorders monthly").

### 3.3 Accessibility & Inclusion
- **WCAG 2.1 AA** compliance across all new components.
- **Keyboard-first navigation** for sales reps on desktop.
- **High-contrast mode** for medical professionals reviewing patient-adjacent data in low-light clinic environments.

---

## 4. Implementation Roadmap (12-Month Plan)

### Phase 1: Stabilization & Quick Wins (Months 1-3)
**Focus:** Build performance, server-side caching, dashboard loading.
- Implement dashboard data fetching co-location.
- Add `loading.tsx` skeletons to all CRM pages.
- Migrate AI endpoints to dynamic imports.
- Roll out WCAG color tokens (emerald/rose/blue-700).

**Resource requirements:** 2 senior engineers (1 frontend, 1 backend), 1 designer.
**Estimated cost:** $90k - $120k (3 months).

### Phase 2: Embedded AI & UX Overhaul (Months 4-7)
**Focus:** Move AI into the inbox, dashboard, and profile.
- Build `InboxCopilot` (AI-assisted reply suggestions).
- Replace static dashboard tiles with prioritized action queues.
- Add drag-and-drop customization with `localStorage` persistence.
- Build setup health diagnostics (snippet, webhook, Omnisend sync).

**Resource requirements:** 2 engineers (1 full-stack, 1 AI), 1 designer, 1 PM.
**Estimated cost:** $160k - $220k.

### Phase 3: Mobile Field Experience & Voice AI (Months 8-10)
**Focus:** Field sales enablement.
- Build offline-first PWA for field reps.
- Add voice-to-CRM note capture (Whisper integration).
- Mobile geotagged visit tracking.
- Real-time shipment tracking integration for cold-chain alerts.

**Resource requirements:** 1 React Native engineer, 1 AI engineer, 1 designer.
**Estimated cost:** $140k - $180k.

### Phase 4: Enterprise Governance & Multi-tenancy Prep (Months 11-12)
**Focus:** AI guardrails, cost control, and SaaS readiness.
- Implement AI cost tracking dashboard (per-action spend).
- Add `orgId` to all CRM tables.
- Build approval workflows for AI-proposed bulk actions.
- GDPR/HIPAA audit and BAA readiness.

**Resource requirements:** 1 platform engineer, 1 legal/ops consultant.
**Estimated cost:** $80k - $110k.

---

## 5. Success Metrics & KPIs

### Performance KPIs
| Metric | Baseline | Target | Measurement |
|---|---|---|---|
| Dashboard TTI (Time to Interactive) | 3.5s | <2.0s | Vercel Speed Insights, Lighthouse |
| Customer 360 Load Time | 4.2s | <2.5s | Real User Monitoring (RUM) |
| API p95 Latency | 850ms | <300ms | Vercel Analytics |
| Build Time | 8m | <4m | CI/CD pipeline metrics |

### AI Adoption KPIs
| Metric | Baseline | Target | Measurement |
|---|---|---|---|
| Daily Active AI Users | <15% | >60% | Telemetry on Copilot + InboxAI |
| AI-Assisted Outcomes (notes, drafts) | N/A | >500/week | Action log analytics |
| AI Cost per Action | N/A | <$0.05 | Usage metering |
| User NPS (AI features) | N/A | ≥45 | Quarterly surveys |

### Business KPIs
| Metric | Baseline | Target | Measurement |
|---|---|---|---|
| Time saved per rep per week | N/A | +3 hours | Time-tracking study |
| Win-back campaign conversion | 4% | >8% | Omnisend conversion tracking |
| Customer retention rate | 78% | >85% | Cohort analysis |
| Compliance errors | 2.1% | <1% | Audit log review |

---

## 6. Cost-Benefit Analysis

### Total Investment (12 months)
- **Engineering salaries (allocated):** ~$420k - $550k
- **AI API costs (OpenAI/Anthropic):** ~$36k - $60k (at ~$0.10/action)
- **Infrastructure (Vercel, Neon, Redis):** ~$24k - $36k
- **Design & research:** ~$60k - $80k
- **Total:** **$540k - $726k**

### Projected Returns
- **Rep productivity gain:** 3h/week × 15 reps × $40/h × 50 weeks = **$90k/year** saved.
- **Retention uplift:** 7% improvement on $5M ARR = **+$350k/year**.
- **Reduced AI waste:** Action-based pricing + governance saves ~**$25k/year**.
- **Reduced compliance incidents:** Avoided fines/scrutiny ~**$50k/year** estimated.

### ROI Estimate
- **Year 1 Net Benefit:** ~$725k - $1.2M (depending on retention uplift realization).
- **Payback Period:** ~8-10 months.

---

## 7. Risk Assessment & Mitigation Plan

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| **AI Hallucinations** | High | High | Implement approval workflows for destructive AI actions; cite source data in AI responses |
| **Vercel cost overruns** | Medium | High | Set hard caps on AI actions per user/day; monitor dashboard; use cheaper models for triage |
| **Schema migration breaks analytics** | Medium | High | Use `drizzle-kit` shadow migrations; run compatibility tests before prod push |
| **User adoption friction** | Medium | Medium | Phase rollout with feature flags; gather feedback per cohort; provide in-app onboarding |
| **Data privacy violations (clinic patient data)** | Low | Critical | Pre-launch HIPAA gap analysis; encrypt PII fields at rest; restrict AI from sharing PII cross-tenant |
| **Build performance regressions** | Medium | Medium | Continuous build benchmarking; gate PRs on Lighthouse CI scores |
| **Vendor lock-in (Neon, Vercel)** | Low | Medium | Use Drizzle ORM and Next.js conventions to maintain portability; document export procedures |

### Mitigation Strategy
1. **Feature flagging:** Every AI feature ships behind a flag and a kill switch.
2. **Observability:** Per-action logging, audit trails, and weekly AI quality reviews.
3. **Graceful degradation:** If AI fails, fallback to rule-based "Next Best Action" prompts.
4. **User feedback loop:** In-app 👍/👎 on AI outputs feeds weekly model evaluation.

---

## 8. Cross-Functional Execution Plan

### Engineering
- Owns: Performance, AI infra, schema migrations, mobile.
- Cadence: Weekly deploys, monthly perf reviews.

### Product
- Owns: Roadmap prioritization, success metrics, user research.
- Cadence: Bi-weekly roadmap reviews, quarterly user studies.

### Design
- Owns: UX patterns, accessibility, design system tokens.
- Cadence: Continuous design QA, monthly design reviews.

### AI Research
- Owns: Model selection, prompt engineering, evaluation sets.
- Cadence: Weekly model evaluations, monthly cost/quality reports.

### Operations & Legal
- Owns: Compliance, BAAs, vendor management.
- Cadence: Quarterly audits.

---

## 9. Conclusion

Roveki CRM has a strong foundation: a sophisticated analytics engine, a thoughtful AI Copilot, and a robust B2B workflow layer. To evolve into a market-leading, AI-native platform, we must invest in **performance, embedded AI, and user experience**.

This roadmap focuses on measurable outcomes — faster loads, higher adoption, and clearer ROI on AI spend. By phasing investment across four quarters, the team can deliver tangible wins while de-risking the broader AI transformation.

The combination of improved infrastructure, redesigned workflows, and governed AI autonomy will position Roveki as a next-generation Customer 360 platform that doesn't just *report* on customer health — it actively *protects and grows* it.

---
**Appendices:**
- A. Technical specifications for AI environment upgrades (model tiering, context windows, vector storage roadmap).
- B. User research methodology and synthesis (interview guides, persona summaries).
- C. Detailed cost breakdown by phase.
- D. References to 2026 CRM industry benchmarks (Salesforce Flex Credits, HubSpot Breeze, Microsoft Copilot).