<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

<!-- torsor:rules -->
## Project rules (torsor-helper)

### Non-negotiable principles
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
- **SINGLE-TENANT, multi-user.** One organization, one project, one connected store — decided
  2026-08-01, superseding the multi-tenant pivot (ADR 0013, never greenlit; see
  `docs/plans/multi-tenant-foundation.md`, marked superseded). The app is multi-USER — staff accounts
  with RBAC — and is not, and is not becoming, multi-customer SaaS.
  **Do not add a second organization or project row.** The `org_id`/`project_id` columns on 73 tables
  remain as inert defaults (`'default'`), and **there is no RLS** — nothing enforces isolation, so a
  second tenant would silently read and write the first one's data. They were left in place because
  dropping 146 columns and rewriting every composite unique index across a live 110k-order database
  buys nothing while the values never vary. Treat them as vestigial: do not spread `projectScope()`
  into new tables, do not filter on them, and do not build provisioning on top of them. If
  multi-tenancy is ever genuinely wanted, it starts with RLS, not with these columns.
- **Modular, plugin-based** (see ADR 0014). The app is a small always-on core plus non-core features
  built as plugins that toggle on/off in Super Admin → Plugins. Register in `src/lib/plugins.ts` and gate
  the nav item (`NavItem.plugin`), pages and API routes with `isPluginEnabled(id)`; store plugin secrets in
  the credentials blob. Core (auth, customers, orders/analytics, inbox, tasks, segments) is never a plugin.
  Stripe/Invoices is the first plugin.
- Read the bundled Next.js docs (`node_modules/next/dist/docs/`) before writing Next code — this is
  Next 16 with breaking changes from training data (`proxy.ts` not `middleware.ts`; async `params`/`cookies`).
- **Every push bumps the version + updates "What's new"** (ADR 0018). Bump `package.json`
  `version` AND add/extend an entry in `src/lib/changelog.ts` on every push. Enforced by the
  `.githooks/pre-push` hook (installed via the `prepare` script; bypass a genuine exception with
  `git push --no-verify`).
- **Deploy rollback = Neon Point-in-Time Restore (PITR); local backup is optional.** Fast recovery
  from a broken `main` deploy is done server-side via Neon PITR / branch restore — instant and with
  **zero data-transfer egress**. The local `pnpm db:backup:local` snapshot is NO LONGER required
  before every push: pulling the whole DB over the wire on every push metered enough egress to
  exhaust Neon's data-transfer quota (which took production down). It remains available as an
  **occasional off-platform copy** (`pnpm db:restore:local <file>` to restore), reusing the
  drift-proof backup engine (`buildArchive`) into the gitignored `backups/local/`. The
  `.githooks/pre-push` hook only *reminds* (non-blocking) if no local snapshot exists in the last 7
  days — it does not block a `main` push on it. (Version bump + "What's new" entry per ADR 0018
  remain hard-blocked.)

### Architecture rules (machine-enforced — `torsor guard` flags violations)
- forbid_pattern: `method:\s*['"](POST|PUT|PATCH|DELETE)` in `src/lib/woo/*` — WooCommerce is READ-ONLY — no write HTTP methods in src/lib/woo/ (charter non-negotiable) (per ADR 0007: WooCommerce access is strictly read-only)
- forbid_pattern: `channels\s*:` in `src/lib/omnisend/push.ts` — Omnisend push must not send `channels` — it would alter subscription/consent (charter non-negotiable) (per ADR 0008: Omnisend pushes ne…[truncated]
<!-- /torsor:rules -->
