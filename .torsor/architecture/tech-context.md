---
type: tech-context
status: active
tags: [architecture]
---

# Tech Context

## Stack & versions
- **Next.js 16** (App Router, Turbopack), **React 19**, **TypeScript** (strict).
- **Tailwind v4** (CSS-first `@theme`, no `tailwind.config.js`); shadcn/ui **Base UI** variant
  (`render={<Link/>}`, not `asChild`). Tremor components **vendored** under `src/components/tremor/`
  (the `@tremor/react` npm pkg is Tailwind v3 → incompatible). TipTap rich-text composer.
- **Dual-mode DB:** PGlite (`@electric-sql/pglite`) for local dev / **Postgres over TCP**
  (`node-postgres`) when deployed — selected by presence of `DATABASE_URL`. A `.neon.tech` host
  additionally selects Neon's HTTP driver.
- **Drizzle ORM** (`casing: snake_case`) + drizzle-kit migrations (**0000 → 0027**, ~48 tables); migrations are additive-only on Neon.
- **AI:** the `ai` SDK (v6) → Anthropic direct, or the AI Gateway with `AI_GATEWAY_API_KEY`
  (summaries, enrichment, segment generation, copilot). An **MCP server**
  (`src/app/api/mcp/[transport]/route.ts`, streamable-HTTP, bearer-gated) exposes CRM tools to
  external AI clients.
- **Self-hosted** on Docker Compose (Coolify): app + Postgres + Redis. Every recurring job runs
  **in-process** (`src/lib/runtime/scheduler.ts`, node-cron); the `/api/cron/*` routes trigger the
  same work by hand, guarded by `CRON_SECRET`. Background work is a detached promise — the server
  process outlives the request.
- **Auth:** library-free (NOT next-auth). scrypt (`node:crypto`) password hashing; HMAC-signed session
  cookie (Web Crypto) carrying `{userId, role}`; enforced in `src/proxy.ts`. **Four roles:
  admin / manager / sales / support** (`src/lib/roles.ts`, ranked via `atLeastRole`).
- Optional/graceful-off integrations:
  - **Anthropic** (AI summaries/enrichment/segments/copilot; `ANTHROPIC_API_KEY`, default `claude-haiku-4-5-20251001`)
  - **Resend** (digest + transactional email; `RESEND_API_KEY`/`NOTIFY_FROM`)
  - **Twilio** (SMS + WhatsApp, delivery-status webhooks) and **Telegram** (internal alerts) — configured in **Settings → Connections & Channels**, stored in DB
  - **File storage** (customer documents, brand assets, landing images; `FILE_STORAGE_DIR` → a mounted volume)
  - **Web Push** (service worker + VAPID; `push_subscriptions`)
  - **Omnisend** — read (contacts, campaign stats) always allowed; write (tags/properties/events) gated by `isOmnisendWriteEnabled`, never sends `channels`
- Package manager **pnpm**.

## Constraints
- **WooCommerce REST API is read-only (GET only)** — `torsor guard` forbids write verbs in `src/lib/woo/*` (ADR 0007).
- **Omnisend push never sends a `channels` field** — `torsor guard` forbids `channels:` in `src/lib/omnisend/push.ts` (ADR 0008).
- **Next 16 breaking changes** vs training data: `middleware.ts` → **`proxy.ts`** (Node runtime);
  `params`/`searchParams` are Promises; `cookies()` is async. Always check `node_modules/next/dist/docs/`.
- **PGlite is single-writer** → fine for one local process, which is why the dual-mode split exists.
- **Tailwind v4** means no v3-targeting libraries (hence vendored Tremor).
- **Consent is enforced at send time** (`canContact`), never at enrolment — across inbox and automations.
- Secrets only in `.env.local` + the deploy environment; a live DB password was pasted in chat once and **should be rotated**.

## Env vars
`DATABASE_URL` (unset → PGlite), `PGLITE_DIR`, `WOO_STORE_URL`/`WOO_CONSUMER_KEY`/`WOO_CONSUMER_SECRET`,
`OMNISEND_API_KEY` (+ optional `OMNISEND_READONLY_API_KEY`, `OMNISEND_API_BASE`), `AUTH_SECRET`,
`CRON_SECRET`, `SYNC_CRON`/`DISABLE_SCHEDULER` (local scheduler), `ANTHROPIC_API_KEY` (+ `AI_SUMMARY_MODEL`),
`RESEND_API_KEY`/`NOTIFY_FROM`/`APP_URL`, `BLOB_READ_WRITE_TOKEN`. Twilio/Telegram/chat-widget credentials
are set in the UI (Settings → Connections & Channels), DB-stored. See `.env.example`.

## CI / known issues
- A GitHub Actions workflow runs typecheck + test + lint on push. **CI is currently red because the
  account's Actions billing is failing (jobs never start)** — not a code issue; needs the owner to fix
  GitHub billing.
