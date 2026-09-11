# Roveki Product Feature Analysis And Improvement Strategy

**Date:** 2026-06-26  
**Product:** Roveki CRM  
**Prepared for:** Internal product, engineering, and operations stakeholders

## Executive Summary

Roveki already has a strong product foundation: a differentiated analytics engine, a usable Customer 360 workflow, operational dashboards for sales and support, segmentation and activation tooling, and a credible first-generation messaging and AI assistant layer. The product is strongest when it converts commerce and engagement data into prioritized operator actions such as reorder follow-up, VIP risk intervention, win-back outreach, and segment activation.

The main opportunity is not to add more surface area indiscriminately. It is to reduce setup friction, close action loops, unify fragmented workflows, and evolve the current analytics-heavy CRM into a more operationally complete system. Across the current product, three themes recur:

- High-value features depend on significant configuration before users see value.
- Insights are often stronger than execution, especially where integrations or follow-through are manual.
- Several strategic ambitions are documented, but not yet fully implemented in the shipped product.

External market research from 2024-2026 shows that category leaders are reorganizing their products around four patterns:

- Embedded AI that can take governed actions, not just answer questions.
- Self-service and portal-style workflows for B2B buying and account operations.
- Warehouse-backed, identity-resolved data activation across CRM, messaging, and analytics.
- Mobile and field workflows optimized for offline reliability, low-friction execution, and measurable outcomes.

The highest-priority recommendations are:

1. Reduce time-to-value with guided setup, dependency diagnostics, and first-run activation.
2. Strengthen the Customer 360 into a true execution hub with unified action history and clearer next-best-action orchestration.
3. Close the loop between insights and action across messaging, segments, push, and tasks.
4. Mature AI from approval-only assistance into guarded action automation with observability.
5. Prepare the architecture for self-service B2B workflows, mobile execution, and composable data activation.

## Scope And Methodology

### Evidence Sources

- Codebase review across routes, components, data schema, libraries, settings, docs, ADRs, and tests.
- Product strategy artifacts in `.torsor`, `README.md`, and prior roadmap documents.
- External web research covering CRM, analytics, AI assistants, messaging, CDP, B2B commerce, and mobile field-service trends from 2024-2026.

### Evidence Confidence

- **High confidence:** Feature availability and current behavior confirmed directly in code.
- **Medium confidence:** Pain points inferred from empty states, setup flows, UI copy, and roadmap notes.
- **Low confidence:** End-user sentiment where direct feedback instrumentation is not present in the repository.

### Important Limitation

The current product does not contain a formal in-app feedback system, NPS, CSAT, feature adoption telemetry dashboard, or usability study archive. Where the request asks for user feedback metrics, this document uses the strongest available proxy signals:

- Explicit design/ADR statements about staff needs
- Empty states and setup warnings
- Feature guardrails and capability constraints
- Existing operational metrics already surfaced in the product

## Product Map

### Current Feature Coverage

| Area | Major Capabilities | Current Maturity | Primary Value |
| --- | --- | --- | --- |
| Customer 360 CRM | Profiles, notes, tasks, deals, documents, tags, owner assignment, AI summary, opportunities, order history | High | Account management and retention workflow |
| Daily Operations | My Day dashboard, triage queues, latest orders, high-risk accounts | High | Operator prioritization |
| Messaging And Live Chat | Inbox, composer, live chat sessions, channel configuration, templates | Medium | Customer outreach and response |
| Segmentation And Activation | Segment builder, previews, exports, Omnisend push, playbooks | High | Campaign targeting and lifecycle activation |
| Analytics And Reporting | Store Pulse, deep-dive analytics, cohorts, product analytics, website analytics | High | Insight generation and performance monitoring |
| Website Tracking And On-Site Engagement | Tracking snippet, popups, web push, visitor analytics | Medium | Identification, retargeting, on-site conversion |
| AI Copilot | Conversational assistant, proposed actions for notes/tasks/tags | Medium | Staff acceleration and summarization |
| Admin, Security, And System Operations | Roles, audit, preferences, connections, sync, costs, credentials | Medium-High | Governance and platform operations |

### Experience Model

```mermaid
flowchart LR
  A[Data Sources<br/>WooCommerce, Omnisend, Channels, Tracking] --> B[Analytics Engine]
  B --> C[Store Pulse And Deep Dive]
  B --> D[Customer 360]
  D --> E[Tasks, Notes, Deals, Messaging]
  C --> E
  F[Segments And Playbooks] --> E
  G[Copilot] --> E
  H[Settings And Connections] --> A
```

## Feature Deep Dives

## 1. Customer 360 CRM

### Current Functionality

The Customer 360 is the product center of gravity. It consolidates contact and clinic/account context, ownership, tasks, notes, deals, documents, tags, AI summaries, reorder intelligence, complaints, profitability views, Omnisend context, and website activity into one account workspace. This is supported by the profile page and adjacent panels such as `quick-actions`, `ai-summary-card`, `opportunities-panel`, `product-intelligence-panel`, `tasks-panel`, `notes-panel`, and `documents-panel`.

### Current Metrics And Performance Signals

- Customer list exposes spend, orders, lifecycle, recency, RFM, health score, predicted next order, and reorder status.
- The profile page surfaces profitability and margin when costs are available.
- Opportunity prompts and reorder cadence are already operationalized as account-level guidance.
- Evidence: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/customers/page.tsx), [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/customers/[key]/page.tsx)

### User Feedback Signals And Pain Points

- Strong strategic signal: staff need “one place” to manage important customer interactions.
- The documented target state still exceeds what is fully implemented, especially around unified comms, help-desk/live-chat depth, and outbound orchestration.
- The profile is rich but dense; it risks overwhelming users who need clearer prioritization and fewer competing panels.
- Several high-value panels depend on upstream data quality and configuration, so profile usefulness can vary significantly by account.

### Competitor And Best-Practice Comparison

- Salesforce, HubSpot, Oracle, and Microsoft are shifting from static record pages to adaptive workspaces that foreground actions, AI prompts, and role-specific context.
- Best-in-class B2B systems increasingly blend account hierarchies, commercial context, recent support activity, and self-service history in one workspace.
- Leading CDP-linked CRM systems also layer decisioning and next-best action directly into the account view rather than separating analytics from execution.

### Improvement Strategy

#### Recommendation 1: Create A Priority-First Customer 360 Layout

**Implementation steps**

1. Introduce a collapsible “Priority Rail” at the top of the profile with:
   - next best action
   - due tasks
   - reorder risk
   - VIP status
   - recent inbound contact
2. Move lower-frequency panels into tabbed or progressive disclosure sections.
3. Add role-based default views for sales, support, and admin users.

**Expected impact**

- Faster profile scanning
- Lower cognitive load
- Higher action completion rate per visit

**Resources required**

- Product design: medium
- Frontend engineering: medium
- QA: low-medium

**Risks**

- Existing users may depend on current panel visibility.
- Mitigation: add a reversible beta layout toggle and capture usage before fully switching.

#### Recommendation 2: Add Unified Action History

**Implementation steps**

1. Merge notes, tasks, deals, outbound messages, inbound interactions, push sends, and important website events into a single filtered timeline.
2. Standardize event schema and actor/source labels.
3. Add action filters by type, user, and date.

**Expected impact**

- Better account continuity
- Less context switching
- Stronger manager visibility into follow-through

**Resources required**

- Backend engineering: medium
- Frontend engineering: medium
- Data migration/schema work: medium

**Risks**

- Inconsistent message logging across channels today.
- Mitigation: implement timeline normalization in stages, beginning with notes, tasks, deals, and inbox events.

### Success Metrics

- Median time to first meaningful action from profile open
- Actions completed per profile session
- Reduction in panel scroll depth before first action
- Increase in accounts with complete activity history

## 2. Daily Operations, Tasks, And Pipeline

### Current Functionality

The operational dashboard provides triage for assigned customers, open and overdue tasks, due-to-reorder accounts, at-risk VIPs, unassigned high-value accounts, latest orders, new customers, and recent notes. Pipeline management exists as a stage-based board connected to deals created from customer pages.

### Current Metrics And Performance Signals

- Dashboard metrics include assigned customers, open tasks, overdue tasks, reorder opportunities, and at-risk VIPs.
- Pipeline includes weighted forecast framing and deal stages.
- Empty states are handled across dashboard queues, which suggests an explicit focus on operational readiness.
- Evidence: [dashboard.ts](file:///Users/magnetoid/Documents/trae_projects/roveki/src/lib/crm/dashboard.ts), [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/dashboard/page.tsx), [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/pipeline/page.tsx)

### User Feedback Signals And Pain Points

- Docs clearly state staff are time-poor and need action recommendations rather than raw reports.
- The pipeline lacks a strong stand-alone creation and workflow orchestration layer.
- Risk identification is strong, but escalation, follow-up sequencing, and SLA-style enforcement appear manual.

### Competitor And Best-Practice Comparison

- Leading CRMs now embed guided work queues, AI-suggested next steps, and structured follow-up cadences into dashboards.
- Enterprise systems also support role-specific boards, service-style SLAs, and queue ownership models.

### Improvement Strategy

#### Recommendation 1: Convert Dashboard Signals Into Managed Work Queues

**Implementation steps**

1. Add status states such as `new`, `in progress`, `blocked`, `completed`, `snoozed`.
2. Allow queue items to create linked tasks automatically with due dates and owners.
3. Introduce SLA timers for response-sensitive items like high-value unassigned accounts or overdue reorder candidates.

**Expected impact**

- Higher throughput on critical accounts
- Better manager oversight
- Reduced risk of insight-without-action

**Resources required**

- Backend engineering: medium
- Frontend engineering: medium
- Product operations design: medium

**Risks**

- Too many automatic tasks can create alert fatigue.
- Mitigation: add thresholds, batch suggestions, and user-level notification preferences.

#### Recommendation 2: Mature Pipeline Into A True Commercial Workflow

**Implementation steps**

1. Add board-side deal creation and quick-edit flows.
2. Introduce stage checklists and mandatory fields for later stages.
3. Add close-lost reason analytics and stalled-deal detection.

**Expected impact**

- Cleaner opportunity hygiene
- Better forecast reliability
- Improved sales coaching data

**Resources required**

- Frontend engineering: low-medium
- Backend engineering: medium
- Analytics engineering: low-medium

**Risks**

- Teams may resist additional stage discipline.
- Mitigation: start with optional checklists, then enforce only in high-value stages.

### Success Metrics

- Queue item completion rate
- Average age of overdue tasks
- Time from risk detection to first outreach
- Deal stage conversion and stall rate

## 3. Messaging, Inbox, And Live Chat

### Current Functionality

Roveki supports a unified inbox across email, SMS, WhatsApp, and Telegram, plus a separate live chat area for widget-driven conversations. Users can compose outbound messages, use templates, and respond in channel context. The system also supports inbound configuration via webhooks and IMAP.

### Current Metrics And Performance Signals

- Connection validation includes latency.
- Push and some channel send paths expose sent, failed, and subscriber-linked counts.
- Delivery status is tracked for supported channels.
- Evidence: [composer.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/components/inbox/composer.tsx), [index.ts](file:///Users/magnetoid/Documents/trae_projects/roveki/src/lib/messaging/index.ts), [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/inbox/page.tsx)

### User Feedback Signals And Pain Points

- Inbox value is highly configuration-dependent.
- Push behaves differently from inbox-native messaging, creating a fragmented communication model.
- Telegram is broadcast-oriented rather than true contact-level conversation.
- Missing addresses or channel config generate dead-end user experiences.

### Competitor And Best-Practice Comparison

- Intercom and Zendesk are pushing toward action-oriented AI resolution with knowledge grounding, multilingual support, and more consistent omnichannel abstractions.
- The category standard is moving from “a lot of channels” to “a unified conversation model with unified logging, automation, and AI resolution.”

### Improvement Strategy

#### Recommendation 1: Unify Conversation And Campaign Logging

**Implementation steps**

1. Standardize how inbox, live chat, push, and outbound campaign events enter message history.
2. Create a conversation abstraction that supports person-level, account-level, and broadcast events.
3. Add channel health warnings directly in compose surfaces before send attempts.

**Expected impact**

- Better historical traceability
- Lower failed-send frustration
- More trustworthy customer timelines

**Resources required**

- Backend engineering: medium-high
- Frontend engineering: medium
- QA across integrations: medium-high

**Risks**

- Existing channel models differ materially.
- Mitigation: normalize event views first, then progressively normalize underlying storage.

#### Recommendation 2: Add AI-Assisted Triage And Reply Actions

**Implementation steps**

1. Classify inbound conversations by intent, urgency, customer value, and suggested owner.
2. Add reply suggestions grounded in customer profile and templates.
3. Let users approve actions like assigning tasks, tagging accounts, or escalating to a manager.

**Expected impact**

- Faster response times
- Higher consistency
- Better coverage for busy teams

**Resources required**

- AI engineering: medium
- Frontend engineering: medium
- Prompt and policy design: medium

**Risks**

- AI replies may be contextually wrong or overconfident.
- Mitigation: keep human approval mandatory until precision benchmarks are met.

### Success Metrics

- First response time
- Failed send rate by channel
- Percentage of interactions logged to account history
- Agent adoption of AI reply suggestions

## 4. Segmentation And Activation

### Current Functionality

Segments can be built, installed, previewed, exported, and pushed to Omnisend. Segment detail pages include member counts, descriptions, and activation controls. Playbook content supports targeting and strategy education.

### Current Metrics And Performance Signals

- Segment member counts and previews are available.
- Omnisend push logs are visible from overview/admin surfaces.
- The segment-to-campaign workflow already exists, but it remains more operator-driven than decisioning-driven.

### User Feedback Signals And Pain Points

- Segment power is strong, but activation remains dependent on user interpretation and external campaign tooling.
- There is limited evidence of automated next-best audience suggestions or predicted performance.
- The bridge between deep analytics and segment execution is still relatively manual.

### Competitor And Best-Practice Comparison

- Twilio Segment, Braze, Klaviyo, and mParticle are moving toward AI-generated audiences, predictive traits, and next-best-action decisioning.
- Best practice is increasingly to suggest not only who belongs in an audience, but what should happen next, in which channel, and with what expected value.

### Improvement Strategy

#### Recommendation 1: Add Suggested Segments And Predicted Lift

**Implementation steps**

1. Generate suggested audiences from recent behavior changes, reorder risk, and value transitions.
2. Show estimated audience size, likely conversion objective, and confidence.
3. Provide one-click approval to install or export.

**Expected impact**

- More activation from non-expert users
- Better use of analytics outputs
- Higher segment creation velocity

**Resources required**

- Data science/analytics engineering: medium-high
- Frontend engineering: medium
- Product analytics design: medium

**Risks**

- Poor recommendation quality will reduce trust.
- Mitigation: start with deterministic heuristics before more complex ML scoring.

#### Recommendation 2: Add Closed-Loop Activation Reporting

**Implementation steps**

1. Capture outbound campaign references per segment export/push.
2. Attribute downstream outcomes where possible.
3. Display “last activation result” and “recommended next activation” on segment pages.

**Expected impact**

- Better understanding of segment value
- Easier prioritization
- Less orphaned segmentation work

**Resources required**

- Integration engineering: medium
- Analytics engineering: medium
- Frontend engineering: low-medium

**Risks**

- Attribution will be incomplete across systems.
- Mitigation: label confidence and source explicitly.

### Success Metrics

- Segment activation rate
- Time from segment creation to first activation
- Reuse rate of suggested audiences
- Incremental revenue or retention from activated segments

## 5. Analytics And Reporting

### Current Functionality

Analytics is one of Roveki’s strongest areas. The product provides Store Pulse, deep-dive analytics, cohorts, customer/product insights, reorder cadence, margin and profitability views, website analytics, and a wide set of visual components. Importantly, the product has already responded to an identified need to explain widgets, not just render them.

### Current Metrics And Performance Signals

- Pulse covers KPIs, trends, VIP risk, revenue, orders, channels, and recent activity.
- Deep dive includes retention, acquisition, cadence, AOV, product/brand performance, funnel, top customers, and RFM.
- Website analytics includes events, visitors, identified rate, top pages, product views, and funnel conversion.
- Evidence: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/page.tsx), [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/analytics/page.tsx), [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/analytics/website/page.tsx)

### User Feedback Signals And Pain Points

- There is explicit evidence that analytics were previously too opaque for non-analyst staff.
- Some metrics are not fully wired, such as discount handling in profitability and period selector limitations.
- Analytics surfaces are informative, but their connection to downstream actions still relies heavily on user initiative.

### Competitor And Best-Practice Comparison

- Amplitude and Mixpanel are moving analytics toward conversational and agentic investigation, with action suggestions and AI tool interoperability.
- The best emerging products connect anomaly detection, behavioral diagnosis, and workflow triggering rather than stopping at charts.

### Improvement Strategy

#### Recommendation 1: Make Every Major Insight Actionable

**Implementation steps**

1. Add action buttons or guided flows to top widgets such as:
   - create segment
   - create task list
   - open affected accounts
   - generate win-back draft
2. Surface impact framing alongside actions, for example “high-risk VIPs worth estimated revenue X”.
3. Add “assign owner” and “schedule follow-up” shortcuts from analytics cards.

**Expected impact**

- Better analytics adoption
- More closed-loop actioning
- Lower skill barrier for non-analyst users

**Resources required**

- Frontend engineering: medium
- Backend integration work: medium
- Product design: medium

**Risks**

- Too many actions could clutter analytics pages.
- Mitigation: prioritize the top five most-used widgets first.

#### Recommendation 2: Add Explainability, Anomaly Detection, And Confidence Labels

**Implementation steps**

1. Attach confidence and data freshness labels to derived metrics.
2. Flag data anomalies, tracking failures, and model uncertainty.
3. Add plain-language summaries for major weekly or monthly changes.

**Expected impact**

- Higher user trust
- Faster interpretation
- Better issue detection when integrations fail

**Resources required**

- Analytics engineering: medium
- Frontend engineering: low-medium
- AI summarization support: low-medium

**Risks**

- False alarms can reduce trust.
- Mitigation: conservative anomaly thresholds and operator feedback controls.

### Success Metrics

- Widget-to-action conversion rate
- Analytics session to CRM action rate
- Reduction in “no follow-up” high-risk insights
- Trust score from internal user survey once introduced

## 6. Website Tracking, Popups, And Push

### Current Functionality

Roveki supports tracking snippet installation, event capture, identified visitor analytics, popup management, and web push setup with subscriber reporting and sends. This creates a meaningful on-site engagement layer for a CRM-centered product.

### Current Metrics And Performance Signals

- Website analytics tracks event totals, visitors, identified rate, funnel steps, top pages, top events, and product views.
- Push tracks subscriber count, linked subscribers, sent, failed, and recent sends.
- Popup and tracking setup pages include explicit dependency guidance.

### User Feedback Signals And Pain Points

- These features are highly dependent on snippets being correctly installed and ordered.
- Empty states are clear, but time-to-value remains high.
- Website activity value drops when identification coverage is low or event flows fail.

### Competitor And Best-Practice Comparison

- Modern customer engagement platforms reduce instrumentation friction with guided install checks, health diagnostics, and identity-resolution feedback.
- Best practice is to present instrumentation quality as a first-class product surface, not buried in setup documentation.

### Improvement Strategy

#### Recommendation 1: Build A Tracking And Push Setup Wizard

**Implementation steps**

1. Create a multi-step installation wizard with automatic verification checks.
2. Add real-time health status for snippet firing, identity rate, push readiness, and popup rendering.
3. Provide remediation steps inline when the system detects missing or broken setup.

**Expected impact**

- Faster activation
- Better data completeness
- Lower admin frustration

**Resources required**

- Frontend engineering: medium
- Backend diagnostics: medium
- QA on website install paths: medium

**Risks**

- Diagnostics across many storefront variations can be hard.
- Mitigation: begin with baseline health checks and progressively broaden them.

#### Recommendation 2: Link On-Site Behavior Directly To CRM Plays

**Implementation steps**

1. Add triggers from website activity to tasks, segments, or outreach suggestions.
2. Support behavior-based playbooks such as repeated product view without purchase.
3. Expose “act now” recommendations on website analytics pages.

**Expected impact**

- More value from tracked behavior
- Stronger conversion support
- Better cross-team coordination

**Resources required**

- Analytics engineering: medium
- CRM workflow engineering: medium
- Product strategy design: medium

**Risks**

- Over-triggering could create noise.
- Mitigation: thresholding, batching, and opt-in workflow templates.

### Success Metrics

- Time from snippet installation to first verified event
- Identified visitor rate
- Percentage of behavior signals converted into actions
- Push delivery success rate

## 7. AI Copilot

### Current Functionality

The Copilot currently acts as a conversational read assistant with limited write proposals that require approval. It can help generate notes, tasks, and tag changes, but does not directly message customers or perform destructive actions.

### Current Metrics And Performance Signals

- The product has model/provider settings and AI customization.
- There is evidence of AI feature gating and graceful degradation when keys are absent.
- Build/performance notes in engineering journals suggest AI SDK adoption increased build cost.

### User Feedback Signals And Pain Points

- The current Copilot is useful but constrained.
- It risks feeling disconnected because it lives as a destination instead of being deeply embedded into inbox, customer profile, dashboard queues, and analytics flows.
- There is no visible observability layer for AI suggestion quality or acceptance rate.

### Competitor And Best-Practice Comparison

- Leaders such as Salesforce, HubSpot, Microsoft, Oracle, Intercom, and Zendesk are embedding AI directly into workflows and increasingly pricing it by action or resolution.
- Strong enterprise AI patterns now include approvals, guardrails, usage metering, auditability, and action observability.

### Improvement Strategy

#### Recommendation 1: Embed AI Inside Existing Workflows

**Implementation steps**

1. Add contextual AI actions in:
   - inbox triage
   - customer profile summaries
   - dashboard queue resolution
   - analytics insight explanation
2. Keep the standalone Copilot, but make it secondary to in-flow assistance.
3. Log every suggestion, approval, rejection, and outcome.

**Expected impact**

- Higher AI usage
- More practical time savings
- Better model tuning signals

**Resources required**

- Frontend engineering: medium
- AI engineering: medium
- Analytics/telemetry: medium

**Risks**

- AI overexposure may create noise or trust issues.
- Mitigation: restrict initial use to high-confidence tasks with clear review affordances.

#### Recommendation 2: Add AI Governance And ROI Instrumentation

**Implementation steps**

1. Track suggestions generated, approved, rejected, edited, and completed.
2. Add per-workflow usage budgets and role-based permissions.
3. Publish an internal AI operations dashboard.

**Expected impact**

- Safer adoption
- Better cost control
- Clearer business case for future AI expansion

**Resources required**

- Backend engineering: medium
- Admin UX: low-medium
- Data instrumentation: medium

**Risks**

- Governance may slow experimentation.
- Mitigation: start with transparent measurement before introducing hard limits.

### Success Metrics

- AI suggestion acceptance rate
- Time saved per supported workflow
- Percentage of AI actions completed successfully
- AI cost per completed business outcome

## 8. Admin, Configuration, Security, And Reliability

### Current Functionality

The platform includes user and role management, account settings, audit log, credential management, connection validation, sync operations, costs import, preferences, and system/admin views. Role gating and auditability are clear strengths.

### Current Metrics And Performance Signals

- Connection validation exposes latency and status.
- Admin/system pages surface usage and recent runs.
- Audit log provides searchable action history.
- Evidence: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/settings/audit/page.tsx), [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/admin/system/page.tsx), [index.ts](file:///Users/magnetoid/Documents/trae_projects/roveki/src/lib/connections/index.ts)

### User Feedback Signals And Pain Points

- Initial setup is broad and configuration-heavy.
- README documents migration/reset caveats and data collision risks.
- Capability access is strongly role-gated, which improves control but can create admin bottlenecks.
- Automated test coverage appears narrow relative to the breadth of the user-facing product.

### Competitor And Best-Practice Comparison

- Enterprise systems increasingly expose observability, AI governance, and system health as first-class admin experiences.
- Strong reliability UX now includes guided diagnostics, progressive setup, and environment health checks.

### Improvement Strategy

#### Recommendation 1: Build A Unified System Health Center

**Implementation steps**

1. Consolidate connections, sync health, channel status, tracking health, push readiness, AI readiness, and recent failures in one screen.
2. Add severity levels and remediation guidance.
3. Expose last successful event, last failure, and estimated business impact.

**Expected impact**

- Faster troubleshooting
- Lower admin burden
- Reduced downtime for dependent features

**Resources required**

- Backend aggregation work: medium
- Frontend engineering: medium
- Product ops design: low-medium

**Risks**

- Health logic may be incomplete initially.
- Mitigation: clearly label supported diagnostics and add breadth incrementally.

#### Recommendation 2: Expand Reliability Engineering Around Critical Workflows

**Implementation steps**

1. Add focused automated tests for inbox, profile actions, setup flows, segment activation, and tracking diagnostics.
2. Add feature-level instrumentation around key failures.
3. Introduce error budgets or severity-based alerting for operational integrations.

**Expected impact**

- Fewer regressions
- Better confidence in releases
- Faster incident response

**Resources required**

- QA and engineering: medium-high
- Test infrastructure: medium
- Observability work: medium

**Risks**

- Test authoring can slow feature velocity.
- Mitigation: prioritize the highest-value, highest-risk flows first.

### Success Metrics

- Setup completion rate
- Mean time to diagnose integration failures
- Regression rate in critical workflows
- Admin time spent on configuration support

## Comparative Analysis

### Competitor Pattern Matrix

| Capability Pattern | Roveki Today | Category Leaders | Gap |
| --- | --- | --- | --- |
| Action-oriented AI | Suggests notes/tasks/tags with approval | Embedded agents that classify, act, resolve, and orchestrate | Medium-High |
| Unified conversation model | Strong inbox plus live chat, but fragmented push and some channel inconsistency | Unified cross-channel history and action workflows | Medium |
| Adaptive workspace UX | Strong but dense account pages and multiple destinations | Role-based adaptive workspaces with in-flow AI | Medium |
| Self-service B2B operations | Limited | Portals, self-serve buying, approvals, unified commerce | High |
| Segmentation intelligence | Strong rules and exports | AI audience generation and decisioning | Medium |
| Analytics-to-action loop | Strong insights, partial follow-through | Conversational analytics with direct execution | Medium |
| Setup and diagnostics UX | Functional but admin-heavy | Guided setup, health centers, proactive diagnostics | High |
| Mobile and field readiness | Minimal | Offline-first, low-tap, AI-assisted field workflows | High |

### What Roveki Already Does Well

- Rich, differentiated analytics tied to real account workflows
- Strong Customer 360 orientation
- Clear operator-centric product philosophy
- Thoughtful safety around destructive or AI-assisted actions
- Useful B2B segmentation and lifecycle tooling

### Where Competitors Are Pulling Ahead

- AI embedded directly inside workflows
- Usage-governed, observable automation
- Lower-friction onboarding and system diagnostics
- Stronger self-service and mobile operating models
- More unified data activation and decisioning

## Prioritized Improvement Roadmap

### Priority Heatmap

```mermaid
quadrantChart
    title Improvement Priorities
    x-axis Low Complexity --> High Complexity
    y-axis Low Impact --> High Impact
    quadrant-1 Quick Wins
    quadrant-2 Strategic Bets
    quadrant-3 Low Priority
    quadrant-4 Foundational Work
    "Priority-first Customer 360": [0.38, 0.82]
    "Tracking setup wizard": [0.34, 0.79]
    "Unified action history": [0.61, 0.85]
    "Dashboard work queues": [0.47, 0.81]
    "Embedded AI in workflows": [0.63, 0.78]
    "AI governance dashboard": [0.44, 0.67]
    "Closed-loop segment reporting": [0.56, 0.72]
    "System health center": [0.45, 0.74]
    "Self-service B2B portal readiness": [0.82, 0.89]
    "Mobile and offline execution": [0.88, 0.84]
```

### Phased Roadmap

```mermaid
gantt
    title 12-Month Improvement Roadmap
    dateFormat  YYYY-MM-DD
    section Foundation
    Tracking setup wizard               :a1, 2026-07-01, 45d
    System health center                :a2, 2026-07-15, 60d
    Critical workflow test expansion    :a3, 2026-07-01, 75d
    section Workflow
    Priority-first Customer 360         :b1, 2026-08-15, 60d
    Dashboard work queues               :b2, 2026-09-01, 60d
    Unified action history              :b3, 2026-09-15, 75d
    section Activation
    Closed-loop segment reporting       :c1, 2026-10-15, 60d
    Website behavior to CRM plays       :c2, 2026-10-15, 60d
    section AI
    Embedded AI workflows               :d1, 2026-11-01, 75d
    AI governance dashboard             :d2, 2026-11-15, 60d
    section Strategic Expansion
    Self-service B2B portal readiness   :e1, 2027-01-15, 90d
    Mobile and offline execution plan   :e2, 2027-02-01, 90d
```

### Prioritization Summary

#### Highest Priority

- Tracking and push setup wizard
- System health center
- Priority-first Customer 360
- Dashboard work queues
- Unified action history

#### Medium-Term Strategic Priority

- Embedded AI in workflows
- AI governance and ROI instrumentation
- Closed-loop segment reporting
- Website behavior to CRM plays

#### Long-Term Strategic Expansion

- Self-service B2B portal and account operations
- Mobile and offline execution for field teams

## Success Metrics Framework

### Adoption Metrics

- Time-to-value from setup start to first meaningful workflow completion
- Weekly active users by role
- Feature adoption by workflow category
- Share of active accounts with complete activity timelines

### Efficiency Metrics

- Time from risk detection to action
- Message first-response time
- Time to configure a new environment
- Manual steps per common workflow

### Engagement And Satisfaction Metrics

- Internal user satisfaction score by role
- Task completion rate from dashboard queues
- Analytics-to-action conversion rate
- AI suggestion acceptance and edit rate

### Reliability Metrics

- Integration failure rate
- Tracking snippet verification rate
- Regression rate in critical flows
- Mean time to detect and resolve configuration issues

### Commercial And Lifecycle Metrics

- Reorder conversion rate
- Win-back success rate
- VIP retention rate
- Segment activation lift

## Implementation Guidance

### Recommended Delivery Principles

- Ship improvements around complete workflows, not isolated features.
- Prioritize configuration reduction before adding major new capability.
- Treat observability and success measurement as part of feature definition.
- Make AI measurable, governable, and embedded.
- Add role-based UX defaults to reduce cognitive load without reducing flexibility.

### Recommended Team Model

| Workstream | Recommended Ownership |
| --- | --- |
| Setup and system health | Platform + frontend |
| Customer 360 and dashboard workflow | Product + frontend + backend |
| Messaging and timeline unification | Backend/integrations + frontend |
| Analytics-to-action | Analytics engineering + frontend |
| AI embedding and governance | AI engineering + product ops |
| Strategic self-service and mobile planning | Product strategy + architecture |

## Conclusion

Roveki is already a serious internal product with a differentiated core. Its advantage is not generic CRM coverage. Its advantage is the combination of commerce intelligence, lifecycle visibility, and action-oriented account management. The next stage of product maturity should focus on making that advantage easier to activate, more closed-loop in execution, and more resilient across roles, channels, and configurations.

The most important near-term move is to reduce friction and unify action. The most important strategic move is to prepare Roveki for governed automation, self-service workflows, and mobile execution. If the team executes those two moves well, the product can become materially more professional, faster to adopt, and more aligned with 2026 market expectations without losing its current strengths.

## Appendix A: Internal Evidence References

- Product charter: [charter.md](file:///Users/magnetoid/Documents/trae_projects/roveki/.torsor/charter.md)
- North-star goals: [0002-crm-north-star-the-five-customer-outcome-goals.md](file:///Users/magnetoid/Documents/trae_projects/roveki/.torsor/architecture/decisions/0002-crm-north-star-the-five-customer-outcome-goals.md)
- Customer 360 strategy: [0004-customer-360-profile-is-the-product-s-center-of-gravity.md](file:///Users/magnetoid/Documents/trae_projects/roveki/.torsor/architecture/decisions/0004-customer-360-profile-is-the-product-s-center-of-gravity.md)
- Next best action strategy: [0009-surface-the-next-best-action-not-just-data.md](file:///Users/magnetoid/Documents/trae_projects/roveki/.torsor/architecture/decisions/0009-surface-the-next-best-action-not-just-data.md)
- Analytics explainability: [0011-every-analytics-widget-must-explain-itself.md](file:///Users/magnetoid/Documents/trae_projects/roveki/.torsor/architecture/decisions/0011-every-analytics-widget-must-explain-itself.md)
- Product overview: [README.md](file:///Users/magnetoid/Documents/trae_projects/roveki/README.md)
- Store Pulse: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/page.tsx)
- Deep-dive analytics: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/analytics/page.tsx)
- Website analytics: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/analytics/website/page.tsx)
- Dashboard: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/dashboard/page.tsx)
- Customers list: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/customers/page.tsx)
- Customer 360: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/customers/[key]/page.tsx)
- Inbox: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/inbox/page.tsx)
- Live chat: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/chat/page.tsx)
- Pipeline: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/pipeline/page.tsx)
- Segments: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/segments/page.tsx)
- Segment detail: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/segments/[id]/page.tsx)
- Product analytics: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/products/page.tsx)
- Product detail: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/products/[id]/page.tsx)
- Copilot: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/copilot/page.tsx)
- Connections and settings: [page.tsx](file:///Users/magnetoid/Documents/trae_projects/roveki/src/app/settings/connections/page.tsx)

## Appendix B: External Research Sources

### CRM, AI, And Workflow Platforms

- Salesforce Agentforce pricing and action model: [salesforce.com](https://www.salesforce.com/news/press-releases/2025/05/15/agentforce-flexible-pricing-news/)
- Salesforce FY26 product highlights: [salesforce.com](https://www.salesforce.com/news/stories/fy26-q1-highlights/)
- HubSpot Fall 2025 Spotlight: [hubspot.com](https://www.hubspot.com/company-news/fall-2025-spotlight)
- HubSpot Breeze agents: [hubspot.com](https://www.hubspot.com/products/artificial-intelligence/breeze-ai-agents?id=60&p=433)
- Microsoft Build 2025 book of news: [news.microsoft.com](https://news.microsoft.com/build-2025-book-of-news/)
- Oracle AI agent marketplace and AI-first CX direction: [oracle.com](https://www.oracle.com/artificial-intelligence/ai-agents/oracle-announces-ai-agent-marketplace/)
- ServiceNow unified AI platform: [servicenow.com](https://www.servicenow.com/blogs/2025/unified-ai-platform-ready-anything)

### Messaging And Customer Engagement

- Intercom pricing: [intercom.com](https://www.intercom.com/pricing?exp=vbp_2_0_starter&var=variation_1)
- Intercom Fin AI resolutions: [intercom.com](https://www.intercom.com/help/en/articles/8205718-fin-ai-agent-resolutions)
- Zendesk Resolution Platform: [zendesk.com](https://www.zendesk.com/newsroom/press-releases/zendesk-unveils-powerful-new-ai-capabilities-within-the-resolution-platform-to-accelerate-service-at-scale/)

### Segmentation, CDP, And Decisioning

- Twilio Segment composable CDP: [segment.com](https://segment.com/composable-cdp/?ref=nav)
- Twilio Segment AI general availability: [twilio.com](https://www.twilio.com/en-us/changelog/2025/twilio-segment-ai-releases-general-availability)
- Hightouch overview: [hightouch.com](https://hightouch.com/)
- Hightouch AI decisioning direction: [hightouch.com](https://hightouch.com/blog/hightouch-funding-series-c)
- Braze AI announcements: [braze.com](https://www.braze.com/resources/articles/2025-braze-ai-announcements)
- Klaviyo AI and Segments AI: [klaviyo.com](https://www.klaviyo.com/newsroom/klaviyo-ai)
- mParticle next best actions: [docs.mparticle.com](https://docs.mparticle.com/guides/customer-360/predictions/next-best-actions/create-next-best-action/)

### Analytics

- Amplitude AI agents: [amplitude.com](https://amplitude.com/press/ai-agents)
- Amplitude MCP launch: [amplitude.com](https://amplitude.com/press/amplitude-brings-behavioral-data-into-ai-tools-with-mcp-launch)
- Mixpanel MCP server: [mixpanel.com](https://mixpanel.com/blog/mixpanel-mcp-server/)

### B2B Commerce And Buyer Trends

- Gartner rep-free buying preference: [gartner.com](https://www.gartner.com/en/newsroom/press-releases/2025-06-25-gartner-sales-survey-finds-61-percent-of-b2b-buyers-prefer-a-rep-free-buying-experience)
- Gartner validation of AI-generated insights: [gartner.com](https://www.gartner.com/en/newsroom/press-releases/2026-05-20-gartner-survey-finds-sixty-nine-percent-of-b-two-b-buyers-turn-to-sales-reps-to-validate-ai-generated-insights)
- Shopify unified commerce for B2B: [shopify.com](https://www.shopify.com/enterprise/blog/unified-commerce-b2b-software)
- Shopify B2B trends: [shopify.com](https://www.shopify.com/au/enterprise/blog/b2b-ecommerce-trends-statistics)

### Field And Mobile Workflows

- Microsoft Dynamics 365 Field Service 2025 wave 1: [learn.microsoft.com](https://learn.microsoft.com/en-us/dynamics365/release-plan/2025wave1/service/dynamics365-field-service/)
- Microsoft Dynamics 365 Field Service 2026 wave 1: [learn.microsoft.com](https://learn.microsoft.com/en-us/dynamics365/release-plan/2026wave1/service/dynamics365-field-service/planned-features)
- ServiceNow field service management: [servicenow.com](https://www.servicenow.com/products/field-service-management.html)
- Oracle Fusion field service: [oracle.com](https://www.oracle.com/eg/cx/service/field-service-management/)

## Appendix C: Research Data Highlights

| Finding | Value | Implication |
| --- | --- | --- |
| B2B buyers preferring rep-free buying | 61% | Self-service workflows should expand, especially for routine account operations |
| B2B buyers using reps to validate AI-generated insights | 69% | AI should accelerate workflows, but human review remains critical |
| AI pricing trend | Action, resolution, and credit-based models | Internal AI ROI should be tracked by completed business outcome |
| Field software UX trend | Offline-first and fewer-tap execution | Any mobile expansion should optimize for reliability before breadth |

