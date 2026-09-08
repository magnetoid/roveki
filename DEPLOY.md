# Deploying to Vercel

This app runs in **two modes** from one codebase:

| | Local dev | Vercel (production) |
|---|---|---|
| Database | Embedded **PGlite** (`./.pgdata`) | Hosted **Neon** Postgres |
| Selected by | `DATABASE_URL` **unset** | `DATABASE_URL` **set** |
| Scheduler | in-process `node-cron` | **Vercel Cron** → `/api/cron` |
| Full backfill | `pnpm backfill` / Sync UI | `pnpm backfill` (run locally) |
| Incremental sync | scheduler / Sync UI | Vercel Cron + Sync UI |

Why this split: Vercel functions are **stateless and time-limited**, so PGlite (a file on disk) can't persist there and a 30–40 min full sync can't run in one invocation. Neon provides durable Postgres; the heavy one-time backfill runs from your machine; Vercel only does fast incremental syncs.

---

## 1. Create the Neon database

1. In the **Vercel dashboard → Storage → Create Database → Neon** (or neon.tech directly).
2. Copy the **connection string** (looks like `postgresql://user:pass@ep-xxx.region.aws.neon.tech/neondb?sslmode=require`).
   - If you create it via Vercel's integration, `DATABASE_URL` is added to your project's env vars automatically.

## 2. Backfill history into Neon (from your machine)

The 100k-order pull is too long for any serverless function, so run it locally pointed at Neon:

```bash
# .env.local
DATABASE_URL=postgresql://…neon.tech/neondb?sslmode=require
WOO_STORE_URL=https://dermadirect.co.uk
WOO_CONSUMER_KEY=ck_…        # read-only key
WOO_CONSUMER_SECRET=cs_…

pnpm db:migrate     # create the schema on Neon (DATABASE_URL is set → targets Neon)
pnpm backfill       # full sync + analytics + segments into Neon (can take 30+ min)
```

`pnpm backfill` refuses to run unless `DATABASE_URL` is set, so it can't accidentally write to your local PGlite.

## 3. Configure the Vercel project

Set these in **Vercel → Project → Settings → Environment Variables** (Production + Preview):

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon connection string (auto-added by the Neon integration) |
| `CRON_SECRET` | `openssl rand -hex 32` — protects `/api/cron` |
| `AUTH_SECRET` | `openssl rand -hex 32` — **required**, signs session cookies |
| `WOO_STORE_URL` | `https://dermadirect.co.uk` |
| `WOO_CONSUMER_KEY` | read-only Woo key |
| `WOO_CONSUMER_SECRET` | read-only Woo secret |
| `OMNISEND_API_KEY` | Omnisend write key (optional; can also be set in Settings UI) |
| `OMNISEND_READONLY_API_KEY` | optional read-only key for Connections checks |

Optional feature keys (each degrades gracefully if unset):

| Variable | Enables |
|---|---|
| `ANTHROPIC_API_KEY` | AI customer summaries (§22). `AI_SUMMARY_MODEL` optionally overrides the model. |
| `RESEND_API_KEY` + `NOTIFY_FROM` | Daily task/reorder digest emails via the cron (§9). `NOTIFY_FROM` must be a Resend-verified sender. |
| `APP_URL` | Your deployed URL — used for dashboard links inside digest emails. |

> Credentials can alternatively be entered in the deployed **Settings** page — they're stored in Neon. Env vars are the fallback/default.
>
> **Security:** `AUTH_SECRET` and `CRON_SECRET` are not optional in production — without `AUTH_SECRET` sessions are signed with a known dev default (forgeable), and without `CRON_SECRET` the `/api/cron` endpoint is unauthenticated.

### Create the first admin user

Login is required for every route, so create at least one account (run locally against Neon, same as the backfill — `DATABASE_URL` set):

```bash
pnpm user:create --email you@derma.co --password 'strong-password' --role admin --name 'Your Name'
```

Then manage everyone else in the app: **System → Users** (add staff, roles, reset passwords), and change your own password via the header → **Your account**. Admins also get **Product costs** (margin import, §16) and **Audit log** (§19).

## 4. Deploy

```bash
git push          # if connected to the Vercel Git integration
# or
vercel --prod
```

Build command is the default `next build`. No special config needed — `serverExternalPackages` keeps PGlite out of the serverless bundle, and the Neon driver is serverless-native.

## 5. Scheduling (Vercel Cron)

`vercel.json` registers a daily cron:

```json
{ "crons": [{ "path": "/api/cron", "schedule": "0 2 * * *" }] }
```

- Runs the **incremental** pipeline: sync changed orders → recompute → refresh segments → push enabled segments.
- Vercel automatically sends `Authorization: Bearer $CRON_SECRET`; the route rejects anything else.
- **Hobby plan** runs crons at most **once per day** — the schedule above is Hobby-safe. On **Pro** you can make it more frequent (e.g. every 6 h: `0 */6 * * *`).
- Function time budget: `/api/cron` and `/api/sync` set `maxDuration = 300` (Pro). On Hobby this is capped at 60 s — fine for incremental, but **don't run a full backfill from Vercel**; use `pnpm backfill`.

## 6. Keeping it fresh after deploy

- **Automatic:** Vercel Cron runs the incremental pipeline on schedule.
- **Manual:** the **Sync now** button in the UI triggers an incremental sync (kept alive via `waitUntil`).
- **Re-backfill / schema change:** run `pnpm db:migrate` then `pnpm backfill` locally against Neon again.

---

## Security notes (unchanged on Vercel)

- WooCommerce access is **read-only** (GET only).
- Omnisend push never alters subscription/consent (sends no `channels`).
- Secrets live in Vercel env vars / Neon, never in git. `.env*`, `.pgdata`, `.vercel` stay gitignored.
