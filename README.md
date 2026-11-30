<div align="center">

# Roveki CRM

### The Customer-360 command center for a B2B skincare & aesthetics distributor.

Roveki CRM sits on top of a WooCommerce or Medusa store and turns raw order history into a
multi-user CRM that **knows every account, forecasts every reorder — and now
grades its own forecasts against what actually happened.** Built for a UK
distributor selling professional skincare to clinics, prescribers, nurses,
academies and wholesale partners.

<br/>

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Postgres](https://img.shields.io/badge/Postgres-any%20server-4169E1?logo=postgresql&logoColor=white)
![Drizzle](https://img.shields.io/badge/ORM-Drizzle-C5F74F?logo=drizzle&logoColor=black)
![Tailwind](https://img.shields.io/badge/Tailwind-v4-06B6D4?logo=tailwindcss&logoColor=white)
![Tests](https://img.shields.io/badge/tests-1659%20passing-success)
![Docker](https://img.shields.io/badge/deploy-Docker%20Compose-2496ED?logo=docker&logoColor=white)
![Version](https://img.shields.io/badge/version-0.5.282-blue)

</div>

---

## ✨ What is Roveki CRM?

Omnisend, WooCommerce, Stripe and a spreadsheet can each tell you *part* of the
story. None of them tell you **what to do next for this account, today.**

It pulls the full store order history (**read-only**, from WooCommerce or Medusa), computes analytics
Omnisend can't — RFM, lifecycle, replenishment cadence, predicted next order,
churn risk, health and engagement — and turns those signals into **action**: a
bounded daily work queue, a 360° record per account, a deal pipeline with real
invoicing and payment links, approval-first automations, phone calls that
transcribe themselves, and a prospecting engine that finds new clients on the
map. All multi-user, role-aware and audited.

Money is **GBP, ex-VAT**. Every customer-facing send re-checks consent at the
moment it goes out.

> **The one-liner:** *Your orders go in. A ranked to-do list, a living customer
> record, a revenue pipeline, and consent-safe outreach come out — along with an
> honest account of how often the predictions behind them were right.*

### The full customer journey, under one roof

```
FIND            →  WORK             →  CLOSE            →  KEEP
Lead Finder        Conversations       Deals               Automation
(Google Places,    (calls, email,      (pipeline,          (segments, drips,
 enrichment,        SMS, WhatsApp,      Stripe invoices,    reorder timing,
 import)            Telegram, chat)     payment links)      win-back)
```

Every stage feeds the same customer record, the same timeline, and the same
search box.

---

## 📊 At a glance

| | |
|---|---|
| **Version** | 0.5.282 · 391 changelog entries across 0.4.x–0.5.x |
| **Source** | 1,360 TypeScript files · ~180,000 lines |
| **Surface** | 265 API routes · 107 pages · 303 components |
| **Data** | 84 tables · 110 migrations · ~110k orders mirrored |
| **Tests** | 249 files · **1,659 passing** |
| **Decisions** | 26 ADRs · 24 rules across 10 of them machine-checked |
| **Deploy** | Docker Compose on Coolify · any Postgres · any host that runs the compose file |

---

## 🔒 The charter — the rules that never bend

These are not guidelines. 24 rules across 10 ADRs are checked by a static-analysis
guard (`torsor guard`); the rest are held by tests.

| Rule | Why | Enforced by |
|---|---|---|
| **The store is GET-only. No exceptions.** | The shop is the source of truth and someone's livelihood. A sync bug that writes is unrecoverable. Applies to WooCommerce and Medusa alike. | ADR 0007 · ADR 0030 · `src/lib/medusa/read-only.test.ts` |
| **The one exception writes through a signed channel, never the REST API.** | Creating an order from a CRM draft goes through an HMAC-signed command to our own WordPress plugin — rate-limited, audited, and **off by default** (`wpWriteEnabled`). | ADR 0026 |
| **Omnisend is pull-only by default.** | Pushes are gated behind `isOmnisendWriteEnabled()`, **off by default**. | ADR 0021 |
| **A push must never alter subscription or consent.** | Tag/segment writes send no `channels` field. Getting this wrong un-subscribes real people. | ADR 0008 · `forbid_pattern` on `omnisend/push.ts` |
| **Consent is re-checked at send time**, never at enrolment. | A "Do not contact" tag blocks every channel; an Omnisend unsubscribe blocks email. PECR fines rose to £17.5m / 4% of turnover in Feb 2026. | `canContact()` at every send |
| **Login on every route.** | Anonymous access only for `/login`, `/api/auth/*`, `/api/cron` and signed webhooks. | `proxy.ts` gate · route-auth snapshot test |
| **Every mutation is audited.** | Append-only `audit_log`: who, what, when. | — |
| **Secrets never enter git.** | `.env*`, `.pgdata`, `.filestore` gitignored; credentials live in the database or the deployment environment. | — |
| **Every push bumps the version and the changelog.** | A release you can't identify is a release you can't roll back. | ADR 0018 · `.githooks/pre-push` |

**Default posture: data flows IN. Sync, ingest, recompute and analytics pull
from the source systems and compute here. Any code that writes to a source
system as a side effect of syncing is a charter violation.**

---

## 📚 Table of Contents

- [Feature Tour](#-feature-tour)
- [Does it actually work? — grading the forecasts](#-does-it-actually-work--grading-the-forecasts)
- [Plugin Architecture](#-plugin-architecture)
- [The Brains: Analytics & Scoring](#-the-brains-analytics--scoring)
- [Compliance & Data Protection](#-compliance--data-protection)
- [Observability & Recovery](#-observability--recovery)
- [Integrations & Guardrails](#-integrations--guardrails)
- [Architecture & Tech Stack](#-architecture--tech-stack)
- [Data Model](#-data-model)
- [Getting Started](#-getting-started)
- [Configuration](#-configuration)
- [Scripts](#-scripts)
- [Deployment & Rollback](#-deployment--rollback)
- [Roles & Access](#-roles--access)
- [Project Structure](#-project-structure)
- [Engineering Practices](#-engineering-practices)
- [Testing & Quality](#-testing--quality)
- [Deliberately Off](#-deliberately-off)
- [Architecture Decisions](#-architecture-decisions)
- [Further Reading](#-further-reading)

---

## 🚀 Feature Tour

> An in-app version of this tour lives at **`/about`** (user menu → *About this
> app*) — written for the team, not just developers.

### 📊 Store Pulse — the headline view (`/`)
KPI cards (revenue, orders, repeat rate, AOV, health), revenue & order **trend**,
**new vs returning** customers, **order-status** and **sales-channel** mixes,
recent Omnisend activity and an activity feed — over a date-range window
(default 90 days), ex-VAT.

### 🌅 My Day — the daily command center (`/dashboard`)
A **bounded** work queue, not a firehose. The generated worklist is capped at 25
ranked by expected value, regenerated daily and retired when it stops applying —
because a list of 6,000 items that grows by 145 a day is an alarm that always
fires, and carries no information.

- **Anything a person wrote comes first.** Hand-written tasks outrank every
  generated one; they are commitments, not arithmetic.
- **Due to reorder**, **at-risk VIPs**, **unassigned high-value**, **browsed but
  didn't order**, new customers, latest orders, team notes and a calendar.
- Widgets are drag-to-reorder per user; an AI **Daily Plan** card proposes where
  to start. Reps see their own book; managers and admins see everything.

### 👤 Customer 360 (`/contacts/[key]`)
Everything about an account on one screen:

- **Priority rail** — the "what to do now" summary, computed server-side.
- **Profile & scores** — RFM, lifecycle stage, frequency band, CLV, health score,
  engagement band, predicted next order **and how much to trust it**.
- **Order history** — items, category, refunds, payment method, coupons, channel
  — all ex-VAT.
- **What they pay** — the realised price per unit for each product they buy
  regularly, against what every other clinic pays for the same thing. Free and
  promotional lines are excluded (and counted), because a free unit is not a
  price.
- **Opportunities** — reorder overdue, at-risk VIP, high recent spend,
  browsed-not-bought, second-order candidate — plus an AI next-action.
- **Complaints**, **documents** (on the storage volume), **samples** (with a converted
  flag), **training** (course + product eligibility for prescriber-gated lines).
- **Unified timeline** — orders, notes, tasks, messages, calls, deals, web
  events, push sends and complaints in one filterable feed.
- **AI summary** and **enrichment** on demand.

Contacts don't have to come from orders: add them manually, import a CSV,
capture them from live chat, or pull them from Lead Finder. A **merge** tool
(`/contacts/duplicates`) keeps the book clean and **survives re-syncs** —
merges are recorded in `customer_aliases`, which every derived figure honours.
**Companies** (`/companies`) group contacts into their clinics.

### 📞 Conversations — every channel, one roof (`/inbox`)
**Calls · SMS · WhatsApp · Email · Telegram · Live chat.**

- **Calls (plugin):** click-to-call — your phone rings first, then the client is
  bridged in and hears a recording notice. Recorded, then **transcribed** with
  speaker labels, so every call becomes searchable data on the timeline.
- **Email** — SMTP send + IMAP receive through your own company mailbox, for a
  true two-way thread. Resend is the serverless fallback.
- **SMS & WhatsApp** (Twilio) with inbound webhooks, **Telegram** broadcasts, and
  a website **live-chat** widget whose visitors link to customer records.
- **Templates** with variable substitution and a rich composer with tone,
  translate and one-tap product/reorder-link inserts.
- **Consent guardrails** enforced at send, in the inbox *and* in automations.

### 💼 Deals — the revenue hub (`/deals`, plugin)
Pipeline (prospect → qualified → proposal → negotiation → won/lost) with values,
owners and forecasting, plus a detail page that raises real money:

- **Stripe invoices** (plugin) — create, email, auto-reconcile by webhook.
- **Super Payments links** (plugin) — UK payment links with customer cashback.
- **Sales analytics** (`/analytics/sales`) — win rate, stage conversion, velocity.

### 🛒 Order drafts → real orders (`/orders/drafts/new`)
Build an order with a customer inside the CRM, then push it to WooCommerce as a
native pending order with a pay link — **via the HMAC-signed command channel to
our own WordPress plugin, never the REST API** (ADR 0026). Off unless an admin
enables `wpWriteEnabled`.

### 🧭 Lead Finder — prospect for new business (`/leads`, plugin)
Search Google Places by trade and location, save prospects (deduped), then
enrich: scan their website for emails and socials (free), pull business emails
from **Hunter.io**, match the **Companies House** registry. Import as a contact
in one click — existing customers are linked, never duplicated.

### 🤖 Automation — an in-app campaign engine (`/automation`)
- **Triggers:** a segment, an event (reorder-due / lifecycle-change / tag-added),
  or manual enrolment.
- **Steps:** `send_message` · `wait` · `condition` · `add_tag` · `create_task`,
  built on a full-screen canvas that compiles to jump-indexed linear steps.
- **Approval-first by default** — drafts land in an Approvals queue for a human.
- **Safe by construction:** a per-customer cursor prevents double-enrolment, a
  per-step idempotency key means at most one send per step, bodies are
  snapshotted at save, consent is re-checked at send, and the cron tick advances
  with `FOR UPDATE SKIP LOCKED`.

### 🎯 Segments (`/segments`)
Prebuilt (RFM, lifecycle, frequency, value, replenishment, product affinity) plus
a **custom rules DSL** with AND/OR logic, parameterised fields, and
natural-language → criteria generation. Every model field is reachable —
including `churnRisk`, `predictedClv`, `healthScore` and **`reorderConfidence`**
— and a coherence test fails the build if a field exists in the DSL without
prose and a builder control. Materialises on every sync; one-click push to
Omnisend (dry-run first) or CSV export.

### 🗓️ Tasks, Calendar & Notifications
Task CRUD with due/overdue badges, **Google Tasks** and **Google Calendar**
two-way sync (opt-in, on the same OAuth), a calendar for events and availability,
an in-app notification bell and opt-in **web push** for staff devices.

### 🌐 Website Analytics & on-site campaigns (`/analytics/website`)
A tracking snippet captures pageviews, product views, add-to-cart, checkout and
popup events, identified by visitor and back-linked to a customer once their
email is known. Funnel view plus on-site **popup campaigns** (time / scroll /
exit-intent / nth-visit / cart-value) with impression and click tracking.

### 📈 Analytics, Cohorts, Products & Win-back
- **Analytics** (`/analytics`) — date-range aware, with monthly revenue, pipeline
  by stage, customer-type breakdown, product and category profiles, and
  **realised price per clinic vs the market rate**.
- **Cohorts** (`/cohorts`) — first-order month by 30/60/90/180-day repeat rate.
- **Products** (`/products`) — catalogue, per-product stats, affinity, typical
  price paid.
- **Win-back** (`/winback`) — At-Risk / Lapsed / Can't-Lose.

### 📖 Insights & Help (`/insights`, `/help`)
An in-app operating manual — what every metric and segment means and *why*,
strategy plays, automation recipes, a channel guide — plus 61 help articles.

---

## 🔬 Does it actually work? — grading the forecasts

Most CRMs predict. This one **checks whether the predictions came true**, because
a claim nothing can falsify carries no information however carefully it is
computed — the same defect as a guard that cannot fail.

**`/admin/health` → "Are the forecasts any good?"**

Two instruments, deliberately separate:

- **The forward log** (`prediction_log`) — an append-only record of every reorder
  date, churn risk and 12-month value the app forecasts, judged when it comes
  due. One row per *thing predicted*, not per day, so re-running is free.
- **The backtest** — replays the model over all 105,328 past orders using only
  what was known at each point, so there is an answer today rather than in a
  reorder cycle.

**What it found on the live store:**

| Customer's reorder cycle | Predicted date right | Typical miss |
|---|---|---|
| ≤ 7 days | **80.8%** | 2.8 days |
| ≤ 14 days | 61.2% | 5.5 days |
| ≤ 30 days | 32.0% | 11.1 days |
| ≤ 60 days | 20.1% | 23.7 days |
| > 120 days | **9.9%** | **126 days** |

Accuracy is driven almost entirely by *how often* a customer orders. So every
customer now carries a **`reorderConfidence`** band (high / medium / low / none),
segmentable, and the panel shows the **measured** hit rate for each band — never
a number written into the code, so a label and its track record cannot drift
apart.

Two rules keep the scoring honest, both with tests that go red when broken:

1. **A no-show is a result, not missing data.** The headline rate counts
   customers who never returned in its denominator. Averaging the error in days
   alone can only be done over people who *did* come back — which would score the
   model exclusively on the cases it got right.
2. **Coverage travels with the number.** Customers with no usable cadence are
   excluded from scoring, and the count of them is returned *with* the accuracy
   figures, so no screen can render "82% on time" without also holding the number
   of customers that says nothing about.

Overall: the model is right 52.9% of the time against 45.4% for a constant
predictor — it earns its place, but it is not a precision instrument, and the app
now says so out loud.

---

## 🧩 Plugin Architecture

A small always-on core plus **toggleable plugins** (ADR 0014), switched in
**Super Admin → Plugins**. When a plugin is off its nav entry disappears, its
pages show a "turned off" panel, and its APIs return 403. Each plugin declares
the pages and API routes it owns (`surfaces` in `src/lib/plugins.ts`), and
`plugin-gate-manifest.test.ts` fails the build when one of them has no gate.

| Plugin | Default | Powers |
|---|---|---|
| **Deals & pipeline** | on | `/deals`, `/pipeline`, sales analytics |
| **Automation** | on | the `/automation` campaign engine |
| **Commerce analytics** | on | Products, Cohorts, insights |
| **Tracking & popups** | on | website analytics + on-site campaigns |
| **Live chat** | on | website chat widget → Conversations |
| **Web Push** | on | browser notifications |
| **Win-back** | on | `/winback` lapsed-account worklist |
| **Notes board** | on | `/notes` and the header quick-note button |
| **Companies** | on | `/companies`, company results in search |
| **Deduplication** | on | `/contacts/duplicates`, merge and unmerge |
| **AI Insights** | on | `/insights`, "explain this chart" on Analytics |
| **Calls** | off | click-to-call, recording, transcription |
| **Stripe** | off | invoices on deals |
| **Super Payments** | off | payment links on deals |
| **Lead Finder** | off | `/leads` prospecting |
| **Campaigns** | off | one-off broadcast sends |
| **Landing pages** | off | hosted landing pages + forms |

Core (auth, customers, orders/analytics, inbox, tasks, segments) is never a
plugin. Plugin readiness is a **type-exhaustive map** — adding a plugin without
declaring how to tell whether it's configured fails the build, because badges
that report "configured" with nothing behind them are the same disease as an
alarm that always fires.

---

## 🧠 The Brains: Analytics & Scoring

All money is **line-item totals, ex-VAT, net of refunds**. Only
`completed`/`processing` orders count, each `order_id` is one purchase event,
timing uses the **median** (outlier-proof), and every median cycle reports its
**confidence (n)**.

| Concept | What it is |
|---|---|
| **RFM** | Recency / Frequency / Monetary, each 1–5 → a named bucket (Champions, Loyal, At Risk, Hibernating…). |
| **Lifecycle stage** | New · Active · At-Risk · Lapsed · Churned, from recency vs tenure. |
| **Frequency band** | one-time · occasional (2–3) · regular (4–8) · frequent/VIP (9+). |
| **Reorder cycle** | Median inter-purchase gap → predicted next order; status overdue / due-soon (≤7d) / coming-up (≤14d) — **with a confidence band**. |
| **Churn risk** | 0–100 = P(lapsed), from a survival curve against the customer's *own* cadence. Graded on whether they ordered within 90 days, reported against the base-rate baseline it must beat. |
| **Predicted CLV** | Expected orders over 12 months × AOV, dampened by survival probability. Ex-VAT. |
| **Health score** | 0–100 blend of R/F/M, docked when a reorder is overdue → VIP / Healthy / Needs attention / At risk / Churned. |
| **Engagement band** | From Omnisend activity (90d) + on-site tracking (60d). |
| **Cohorts** | First-order month by 30/60/90/180-day repeat rate. |
| **Product affinity** | Co-purchase strength, grouped by stable `product_id` (rename-safe). |
| **Realised pricing** | `total / quantity` per line — what a clinic actually pays, vs the market median. |

Every widget explains itself in plain English (ADR 0011), and **every figure must
be reproducible by hand** — the standing rule that catches more bugs than any
other.

---

## 🛡️ Compliance & Data Protection

- **Subject access export** — one call assembles everything held about a person
  across every table, including the **profiling record**: what the app predicted
  about them and how it turned out (Art. 15(1)(h)).
- **Erasure** — a child-before-parent sweep across every `customer_key`-bearing
  table, plus identifier sweeps for communications never matched to a contact.
  A schema-driven test walks `information_schema` and **fails if a new
  customer-keyed table escapes the sweep** — and a second test fails if the seed
  doesn't actually populate it, because a sweep over an empty table proves
  nothing.
- **Consent record** — for any contact, when and how consent was obtained, every
  opt-out event and the audit trail, as one exportable document. It is honest
  about absence: where evidence doesn't exist, it says so rather than implying
  consent.
- **Do-not-contact** blocks every channel; an Omnisend unsubscribe blocks email.
  Merging two records **carries the opt-out across durably** — a tag no
  Omnisend pull can overwrite.

---

## 🔭 Observability & Recovery

- **`/admin/health`** — one screen, one answer to "is the app running?". A green
  badge comes from a recorded **success** compared against the job's own
  schedule; a job that has never succeeded ages into red rather than being
  excused.
- **`/admin/errors`** — captured exceptions with fingerprint dedup, release
  tracking and client breadcrumbs, PII-scrubbed.
- **Request IDs and structured logging** through every route.
- **Backups** — scheduled archives to Google Drive with a
  drift-proof engine, plus preview/chain/confirm restore.
- **Rollback** is Neon Point-in-Time Restore where the database is Neon, and a
  scheduled volume snapshot where Postgres runs beside the app — a container
  Postgres has no PITR of its own. `pnpm db:backup:local` is an optional
  off-platform copy either way.

---

## 🔌 Integrations & Guardrails

| Integration | Direction | Notes |
|---|---|---|
| **WooCommerce** | **Read-only** | Orders, customers, products, categories. Never written to (ADR 0007). |
| **Medusa** (v2) | **Read-only** | The same, into the same records, via an id map. An alternative to WooCommerce — connect one store, not both (ADR 0030). |
| **WordPress plugin** | Out (signed) | Our own plugin, reached by HMAC-signed command for order creation. Off by default (ADR 0026). |
| **Omnisend** | Read + gated write | Writes are `seg:*` tags and `roveki_*` properties only, and never touch consent (ADR 0008/0021). |
| **Gmail / any mailbox** | Both | SMTP send + IMAP receive. |
| **Resend** | Out | Serverless fallback + daily digests. |
| **Twilio** | Both | SMS, WhatsApp, and Voice with recording. |
| **Twilio Conversation Intelligence** | In | Speaker-labelled call transcripts. |
| **Stripe** | Both | Invoices on deals; webhook reconciles paid/void. |
| **Super Payments** | Both | UK cashback payment links; webhook marks paid. |
| **Google Places (New)** | Read | Lead Finder business search. |
| **Hunter.io / Companies House** | Read | Optional enrichment. |
| **Google Calendar / Tasks** | Both | Two-way sync on user OAuth. |
| **Telegram** | Both | Broadcasts + inbound replies. |
| **File storage** | Both | Customer documents, brand assets, landing images — on a mounted volume. |
| **MCP server** | In | `/api/mcp` (bearer-gated) exposes CRM tools to external AI clients, read-only by default. |

**Always-on safety rails:** consent at send time · WooCommerce read-only ·
Omnisend never alters consent · approval-first automation · signed/gated webhooks
· recorded calls announce themselves · every mutation audited · external
dependencies **graceful-off** (absent a key, a feature hides rather than breaks).

---

## 🏗️ Architecture & Tech Stack

- **Framework:** Next.js 16 (App Router, server components, `proxy.ts`, async
  `params`/`cookies`) · React 19 · TypeScript strict
- **UI:** Tailwind v4 · shadcn/ui on Base UI · TipTap · GrapesJS editors · sonner
- **Data:** Drizzle ORM over one schema and three drivers, chosen from the
  connection string so the app never has to be told where it is running —
  - **PGlite**, embedded, when `DATABASE_URL` is unset (`./.pgdata`, no Docker)
  - **node-postgres** over TCP for any ordinary server: a container on the
    compose network, Supabase, RDS, your own box
  - **Neon** serverless over HTTP for a `.neon.tech` host
  - `DATABASE_DRIVER` overrides the choice; TLS is inferred from the hostname
    unless `sslmode` says otherwise
- **Analytics:** raw SQL with window functions and CTEs over the Drizzle schema
  (ADR 0024: drizzle for row-level CRUD, raw SQL for aggregation)
- **AI:** Vercel AI Gateway (model ids must be provider-qualified)
- **Payments & voice:** hand-rolled `fetch` clients, HMAC verification in
  `node:crypto` — no vendor SDKs
- **Scheduling:** in-process locally · a **scheduled task calling `/api/cron`**
  in production (the in-process scheduler; see DEPLOY.md)
- **Auth:** library-free DB-backed sessions (signed cookie), RBAC by role, MFA
- **Time:** one clock — Europe/London, with UTC-pinned test infrastructure

```
Lead Finder ──▶ Contacts ◀──(read)── WooCommerce ──▶ Recompute ──▶ Segments ──▶ Omnisend (gated)
                   │                      ▲              │
                   ▼                      │              ▼
              Conversations         WP plugin      My Day · Customer 360 · Automation
              (calls·email·sms·      (signed,            │            │
               wa·tg·chat)          off by default)      │            ▼
                   │                                     │      prediction_log
                   └─────────▶ Deals ──▶ Stripe · Super Payments   (graded later)
```

---

## 🗄️ Data Model

84 tables. The ones that matter most:

| Table | Holds |
|---|---|
| `woo_orders` / `woo_order_items` | The read-only order mirror (~110k orders). |
| `woo_products` / `woo_categories` | Catalogue, with raw payload for fields we parse lazily. |
| `customer_metrics` | One row per unified customer — every computed score. Rebuilt nightly. |
| `customer_aliases` | Merge record. Authoritative: every derived figure folds through it, so merges survive re-syncs. |
| `customer_product_stats` | Per (customer, product) replenishment. |
| `prediction_log` | Append-only: what was forecast, and what actually happened. |
| `segments` / `segment_members` | Criteria + materialised membership. |
| `tasks` | Work items, `source` = manual / auto / automation / google. |
| `messages` / `calls` / `chat_sessions` | Every channel of Conversations. |
| `deals` / `invoices` / `payment_links` | The revenue pipeline. |
| `audit_log` | Append-only record of every mutation. |
| `error_logs` / `job_heartbeats` | Observability. |

> **On `org_id` / `project_id`:** 73 tables carry them as inert `'default'`
> columns. The app is **single-tenant by decision** (ADR 0023, superseding the
> never-greenlit ADR 0013). **There is no RLS** — nothing enforces isolation, so
> a second tenant would silently read the first one's data. Treat them as
> vestigial: don't filter on them, don't build provisioning on them. Real
> multi-tenancy starts with RLS, not with these columns.

---

## 🏁 Getting Started

```bash
# 1. Install
pnpm install

# 2. Configure — WooCommerce (read-only keys) + AUTH_SECRET at minimum
cp .env.example .env.local

# 3. Create the schema (PGlite locally; whatever DATABASE_URL points at if set)
pnpm db:migrate

# 4. Create your first admin user
pnpm user:create --email you@roveki.co --password '••••••' --role admin --name 'You'

# 5. (Optional) load synthetic demo data
pnpm seed

# 6. Run it
pnpm dev        # → http://localhost:3000  (login required)
```

To pull **real** data, add WooCommerce keys (env or **Settings → Connectors**)
and run a sync from **Settings → Data**; for a large first import use
`pnpm backfill`. Most integrations are configured in the UI, each with a built-in
guide, a live test and a connection light.

> **Demo → real data:** the seed uses synthetic IDs that can collide with a real
> store. Before your first real sync run `pnpm db:reset`, then **Full sync**.

---

## ⚙️ Configuration

Set these in `.env.local` or your deployment environment — **or** enter them in
**Settings → Connectors**, where the DB value wins and env acts as fallback.
`.env.example` documents every variable.

| Variable | Required | Purpose |
|---|---|---|
| `WOO_STORE_URL` / `WOO_CONSUMER_KEY` / `WOO_CONSUMER_SECRET` | for real data | WooCommerce REST API — **read-permission keys**. |
| `OMNISEND_API_KEY` (+ `OMNISEND_READONLY_API_KEY`) | for Omnisend | Read + gated write. |
| `DATABASE_URL` | prod | Any Postgres connection string — a compose service, Supabase, RDS, Neon. **Unset → local PGlite, which a redeploy destroys.** |
| `AUTH_SECRET` | **prod** | Signs the session cookie (`openssl rand -hex 32`). |
| `CRON_SECRET` | prod | Bearer secret the scheduler sends to `/api/cron`. Without it the route refuses to run in production rather than sit there unauthenticated. |
| `SMTP_HOST/PORT/USER/PASSWORD/FROM` | email send | Company mailbox. |
| `IMAP_HOST/PORT/USER/PASSWORD` | email receive | Same mailbox → unified inbox. |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_SMS_FROM` / `TWILIO_WHATSAPP_FROM` | SMS/WhatsApp | Twilio senders. |
| `TWILIO_VOICE_FROM` | calls | Caller ID for the Calls plugin. |
| `INBOUND_WEBHOOK_SECRET` | webhooks | Gates Twilio/Telegram/voice webhooks. |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | Stripe plugin | Invoicing + reconciliation. |
| `SUPER_SECRET_KEY` / `SUPER_BRAND_ID` / `SUPER_WEBHOOK_SECRET` | Super Payments | Links + webhook. |
| `GOOGLE_MAPS_API_KEY` / `HUNTER_API_KEY` / `COMPANIES_HOUSE_API_KEY` | Lead Finder | Places + optional enrichment. |
| `AI_GATEWAY_API_KEY` | optional | AI summaries, drafts, segment generation. |
| `APP_URL` | **self-hosted** | The public origin every absolute URL is built from: email links, delivery-status callbacks, the store plugin's embed URLs. Vercel inferred it; a container has nothing to infer it from, so unset means those URLs are empty strings. |
| `RESEND_API_KEY` / `NOTIFY_FROM` | optional | Email fallback and digests. |
| `DATABASE_DRIVER` / `DATABASE_POOL_MAX` | optional | Force `pg` or `neon`; size the connection pool (default 10). |
| `BLOB_READ_WRITE_TOKEN` | optional | Document storage. |
| `PGLITE_DIR` / `SYNC_CRON` / `DISABLE_SCHEDULER` | optional | Local dev knobs. |

`pnpm validate-env` runs automatically on production builds and fails the deploy
on a missing required variable.

---

## 🛠️ Scripts

| Command | Does |
|---|---|
| `pnpm dev` · `pnpm build` · `pnpm start` | Dev server / production build / serve. |
| `pnpm typecheck` · `pnpm lint` | `tsc --noEmit` · ESLint (`--max-warnings 0`). |
| `pnpm test` | The suite — `node --import tsx --test 'src/**/*.test.ts'`. |
| `pnpm check:bundle` | Fails if server-only code reaches the client bundle. |
| `pnpm db:generate` · `db:migrate` · `db:reset` · `db:studio` | Drizzle schema workflow. |
| `pnpm db:backup:local` · `db:restore:local` | Optional off-platform snapshot. |
| `pnpm validate-env` | Assert the required variables are present before a deploy. |
| `pnpm db:clear-data` | Wipe data, keep schema and users. |
| `pnpm backfill` | Full WooCommerce history import, pointed at `DATABASE_URL`. Needed only on a platform with a function time limit — on a container, **Sync → Full re-import** in the UI does the same job. |
| `pnpm backfill:contacts` · `backfill:order-details` | Targeted re-pulls. |
| `pnpm reconcile:full` | Full reconciliation against the store. |
| `pnpm user:create` | Create a staff user. |
| `pnpm seed` · `seed:inbox` | Synthetic demo data. |

---

## ☁️ Deployment & Rollback

Target is **Docker Compose on Coolify**, or any host that can run the compose
file. Full instructions, including scheduling and backups, live in
[`DEPLOY.md`](DEPLOY.md).

| | Local dev | Deployed |
|---|---|---|
| Database | embedded **PGlite** (`./.pgdata`) | **Postgres** beside the app, or managed |
| Files | `./.filestore` | the `app-files` volume (`FILE_STORAGE_DIR`) |
| Redis | none (memory fallback) | a `redis` service on the compose network |
| Driver | PGlite | node-postgres over TCP (Neon's HTTP driver if the host is `.neon.tech`) |
| Selected by | `DATABASE_URL` unset | `DATABASE_URL` set |
| Scheduler | in-process | the same in-process scheduler |
| Migrations | `pnpm db:migrate` | entrypoint, before the port opens |

The compose file runs three services: the app, the Postgres it owns, and a Redis
for rate limiting, the Live presence view and the query cache. Only the app is
published; the other two sit on the compose network with no exposed port. Redis
stores nothing that must survive a restart, so it has no volume and both RDB and
the append-only log are off. Postgres gets 256MB of shared memory rather than
Docker's 64MB default, because the analytics queries go parallel and fail
intermittently below that.

The image is a three-stage build on Node 24 Alpine emitting Next's standalone
output and running as a non-root user. The entrypoint applies migrations before
the server accepts its first request, so a half-migrated database can never
serve a page, and it refuses to start at all without `DATABASE_URL` rather than
falling back to an embedded database that the next redeploy would erase.

Two build-time guards exist because Coolify's defaults would otherwise break the
build quietly, and both are easy to undo by accident:

- the install forces `NODE_ENV=development`, because Coolify injects `production`
  and pnpm would then skip the devDependencies Next needs to compile;
- `DATABASE_URL` is blanked for the build, because Coolify injects the real one
  into the build environment too, and the build-time migration would otherwise
  run against production.

Budget about **4 GB of memory** for the build. Below that the Next compile is
killed and Docker reports exit 137, which looks like a Dockerfile fault and is
not one.

**Full re-imports run from the UI.** A 100k-order store takes 30–40 minutes,
which a long-running server can see through; on a host with a request time limit
it would strand a job at "running", so `SYNC_FULL_DISABLED=1` refuses it there
and `pnpm backfill` does the work from a machine instead.

**Rollback.** On Neon it is Point-in-Time Restore: instant, server-side, no
egress. A container Postgres has no equivalent unless you set up WAL archiving,
so the `postgres-data` volume is the backup surface — have Coolify snapshot it on
a schedule to S3-compatible storage, and test a restore before you need one. If
you would rather not own that, point `DATABASE_URL` at Supabase or Neon and
delete the `db` service. `pnpm db:backup:local` remains an occasional
off-platform copy either way.

Migrations are **additive-only** against production, and idempotent where a
column may already exist.

---

## 🔐 Roles & Access

Login is required on **every** route. Public exceptions: `/login`, `/api/auth/*`,
`/api/cron`, signed webhooks, and the website snippet endpoints.

| Role | Sees |
|---|---|
| **Admin** | Everything — settings, Connectors, plugins, users, Super Admin. |
| **Manager** | All customers, deals, analytics and cohorts; no system config. |
| **Sales** | CRM, Conversations, deals, Lead Finder, automations, their own accounts. |
| **Support** | Conversations and customer support; read-only analytics. |

Role gates go through `ROLE_SETS` (ADR 0022), and a **route-auth snapshot test**
records the gate on all 265 routes — adding one without a gate fails the build.

---

## 📁 Project Structure

```
src/
├─ app/                  # Next.js routes (App Router)
│  ├─ dashboard/         # My Day
│  ├─ contacts/[key]/    # Customer 360 (+ /contacts/duplicates, /companies)
│  ├─ inbox/             # Conversations — all channels
│  ├─ deals/ pipeline/   # Deals hub & kanban
│  ├─ orders/drafts/     # Draft → native Woo order (signed channel)
│  ├─ leads/             # Lead Finder (plugin)
│  ├─ automation/ segments/ campaigns/
│  ├─ analytics/ cohorts/ products/ winback/ insights/ help/
│  ├─ settings/          # Connectors, Templates, Data, AI, Project prefs…
│  ├─ admin/             # Super Admin — plugins, users, health, errors, backups
│  └─ api/               # 265 route handlers
├─ components/           # 303 components
├─ lib/
│  ├─ analytics/         # recompute, scoring, queries, pricing
│  │  └─ predictions/    # forward log, resolver, accuracy, backtest
│  ├─ crm/               # customers, deals, merge, auto-tasks, profile
│  ├─ segments/          # criteria DSL, evaluate, AI generation
│  ├─ automation/        # canvas → steps, engine
│  ├─ compliance/        # GDPR export/erasure, consent record
│  ├─ observability/     # heartbeats, error log, server info
│  ├─ connectors/ leadfinder/ stripe/ superpayments/ twilio/
│  ├─ omnisend/ woo/ wp/ messaging/ backup/
│  └─ plugins, session, roles, audit, settings…
└─ db/                   # Drizzle schema (84 tables) + 110 migrations
```

ADR 0025 freezes the `src/lib` root: new modules go in subdirectories.

---

## 🔧 Engineering Practices

The conventions that keep a codebase this size honest:

- **The gate.** Every change runs `lint && typecheck && test && build &&
  check:bundle` to completion in the background; `GATE_EXIT` is authoritative.
  Never pipe `node --test` through `tail` — it masks real failures.
- **Prove a guard by breaking it.** Any new scanning or invariant test must be
  demonstrated red by breaking the code it guards, then green again. A guard
  that has never failed is a guard nobody has tested.
- **Fix the class, not the instance.** Enumerate from the source of truth and let
  a test iterate it. Hand-enumerated fixes have shipped incomplete more than once.
- **Absence must never read as health.** The dominant defect shape here: a
  missing value taking the most permissive meaning. Empty results, null configs
  and unresolved predictions all have to be distinguishable from "fine".
- **Every figure reproducible by hand.** Tests assert derivations, not snapshots.
- **A comment that makes a behavioural claim is a test name.** Dense prose is an
  asset only while it's true; a wrong comment stops the next reader from checking.
- **Version + changelog on every push** (ADR 0018), enforced by a pre-push hook.
- **`torsor guard`** checks changed files against the ADRs — a boy-scout ratchet:
  pre-existing violations are grandfathered until you touch the file.

---

## ✅ Testing & Quality

- **1,659 tests across 249 files**, on the native Node runner against a throwaway
  in-memory PGlite instance — real SQL, not mocks.
- **Structural guards that fail the build**, not just unit tests:
  - route-auth matrix over all 265 routes
  - GDPR erasure sweep driven by `information_schema`
  - segment DSL field/prose/builder coherence
  - orphan-module reachability with an honest allowlist
  - client-bundle boundary (`check:bundle`)
  - net-revenue basis: every gross line-item sum must be justified
- `pnpm typecheck` (strict) and `pnpm lint --max-warnings 0` gate every change.

---

## 🚫 Deliberately Off

Things that are built but switched off, and why — because a dark feature is a
claim the app makes about itself that isn't true.

| Feature | State | Why |
|---|---|---|
| **Cost of goods / margins** | **Off** | 27.8% of units shipped (203,916 of 733,120) go out on **£0 lines** — bundle contents and nine accessories that are never sold separately. Those goods cost money but carry no revenue, so loading costs today would report heavy losses on healthy products. Re-enables with one boolean once a £0 line is modelled as a cost belonging to the *order*. |
| **Automations** | **Off** | Built and safe, but nothing that reaches a real customer is switched on without the owner's explicit say-so. |
| **Omnisend writes** | **Off** | `isOmnisendWriteEnabled()` — opt-in only. |
| **WooCommerce writes** | **Off** | `wpWriteEnabled` — and the plugin is currently uninstalled from the store. |
| **Multi-tenancy** | **Cancelled** | ADR 0023. The columns remain inert; there is no RLS. |

---

## 📐 Architecture Decisions

26 ADRs in `.torsor/architecture/decisions/`. The load-bearing ones:

| ADR | Decision |
|---|---|
| 0003 | One schema, three drivers — PGlite local, node-postgres or Neon in production *(amended v0.5.282)* |
| 0004 | Customer 360 is the product's centre of gravity |
| 0005 | Library-free auth (not NextAuth) for Next 16 compatibility |
| **0007** | **WooCommerce access is strictly read-only** *(machine-enforced)* |
| **0008** | **Omnisend pushes never alter subscription/consent** *(machine-enforced)* |
| 0009 | Surface the next best action, not just data |
| 0011 | Every analytics widget must explain itself |
| 0012 | In-app automation engine, approval-first |
| 0014 | Modular plugin architecture |
| 0016 | AI narrates SQL-computed numbers, never fabricates them |
| **0018** | **Version + changelog on every push** *(hook-enforced)* |
| 0020 | Blessed API route shape *(machine-enforced)* |
| 0022 | Role gates use `ROLE_SETS` |
| 0023 | Single-tenant until further notice (supersedes 0013) |
| 0024 | Drizzle for CRUD, raw SQL for aggregation *(machine-enforced)* |
| 0025 | Structural decomposition — kernel, feature folders, shims |
| **0026** | **WooCommerce writes only via the audited signed channel** |

---

## 📎 Further Reading

- **`/about`** and **`/help`** in the app — the guided tour and 61 articles.
- [`AGENTS.md`](AGENTS.md) — conventions for working in this codebase. **Read it
  first**: this is Next.js 16, with breaking changes from most training data.
- [`DEPLOY.md`](DEPLOY.md) — deploying on Coolify or any Docker host, scheduling, backups.
- `docs/` — design specs, plans, audits and research notes.
- `.torsor/architecture/decisions/` — the full ADR set.

---

<div align="center">

Built for B2B commerce — turning order history into relationships, one
account at a time.

</div>
