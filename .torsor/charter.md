---
type: charter
status: active
tags: [charter]
---

# Project Charter

## What we are building
**Roveki** is a **CRM and marketing automation application for ecommerce**, and it is **agentic**:
the software does the work and asks a person to approve it, rather than presenting a dashboard and
waiting to be read (ADR 0001).

The customer is the unit of work — one profile holding orders, notes, tasks, tags, deals/pipeline,
AI summaries, opportunity prompts, a comms timeline, profitability/margin and contact details.
Campaigns, journeys, segments and triggered sends run here rather than being handed to a third-party
sender. A store is the spine: orders, products and customers flow in read-only from a commerce
platform — WooCommerce or Medusa — and every derived figure is computed from them by the custom
analytics engine, which is the differentiator and the reason this is not an off-the-shelf CRM.

It began as a read-only WooCommerce analytics and segmentation tool for a single B2B
supplier, and the deployment it grew up in is still that. The product it is being built as is the
sentence above.

## Why it exists
Sales/support staff (≤15) need a single place to see everything about a customer — order history,
reorder cadence, product/brand mix, health, margin, complaints — and act on it (assign owner, log a
note/task, move a deal, push a tag to Omnisend). The custom analytics engine is the differentiator;
the CRM surfaces it for day-to-day staff workflows.

## Goal (the five outcomes every feature serves)
The CRM exists to: **(1) increase retention, (2) improve reactivation, (3) protect VIP accounts,
(4) improve sales follow-up, and (5) give the team a single place to manage every important customer
interaction.** Judge every proposed feature against these five — if it doesn't move one of them, it's
not a priority.

## Non-negotiable principles
- **The default posture is READ-ONLY: data flows IN from WooCommerce and Omnisend, never back.**
  Syncing and computation are strictly one-way — the sync, ingest, recompute and analytics paths
  pull source data, compute over it here, and must never mutate either source system. Any code that
  writes to a source system as a *side effect* of syncing or computing is a charter violation, full stop.
- **WooCommerce REST API: GET only, no exceptions, ever** (ADR 0007, machine-enforced). Not even the
  ADR-0026 exception writes the Woo REST API. That exception — creating an order from a CRM draft —
  goes exclusively through the HMAC-signed command channel (`src/lib/wp/actions/`) to our own plugin,
  which mutates natively inside WordPress; it is rate-limited, audited, and **OFF by default**:
  `wpWriteEnabled` must be explicitly enabled by an admin, and while it is off (the normal state)
  nothing in the app can mutate the store at all.
- **Omnisend: pull-only by default.** Pushes (tag/segment writes) exist behind
  `isOmnisendWriteEnabled()`, which is **OFF by default** — until an admin enables it the app never
  writes to Omnisend. Even when enabled, a push must never alter subscription/consent: tag/segment
  writes send no `channels` field (ADR 0008/0021, machine-enforced).
- **Secrets live only in `.env.local` (gitignored) and the deploy environment** — never committed.
  `.env*`, `.pgdata`, `.filestore`, `node_modules`, `.next` are gitignored (with a `!.env.example` exception).
- **Login is always required** (no anonymous routes except `/login`, `/api/auth/*`, `/api/cron`). RBAC
  with roles admin / manager / sales / support; mutations are audited.
- **External-dependency features are gated and graceful-off** — absent an API key the feature hides
  rather than breaking (AI summaries, Resend digests, Blob documents).
- **Multi-tenant, multi-project, multi-user** (pivot in progress — see ADR 0013). Organizations (tenants) each own multiple projects (connected stores); org-level users/settings are shared, store data is per-project. **Admin-provisioned** — a platform super-admin creates orgs/projects and invites users; no public self-serve signup yet. Isolation: shared Neon DB + `org_id`/`project_id` + Postgres RLS.
- **Modular, plugin-based** (see ADR 0014). The app is a small always-on core plus non-core features
  built as plugins that toggle on/off in Super Admin → Plugins. Register in `src/lib/plugins.ts` and gate
  the nav item (`NavItem.plugin`), pages and API routes with `isPluginEnabled(id)`; store plugin secrets in
  the credentials blob. Core (auth, customers, inbox, tasks, segments) is never a plugin. Orders and store analytics belong to the Online store plugin, which is on by default; a business without an online store switches it off.
  Stripe/Invoices is the first plugin.
- Read the bundled Next.js docs (`node_modules/next/dist/docs/`) before writing Next code — this is
  Next 16 with breaking changes from training data (`proxy.ts` not `middleware.ts`; async `params`/`cookies`).
