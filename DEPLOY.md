# Deploying Roveki CRM

One codebase, two ways to run it. The database driver is chosen from
`DATABASE_URL` at boot, so nothing but configuration changes between them.

| | Local dev | **Coolify / Docker** |
|---|---|---|
| Database | embedded **PGlite** (`./.pgdata`) | **Postgres** over TCP (the `db` container, or any server) |
| Selected by | `DATABASE_URL` unset | `DATABASE_URL` set |
| Files | `./.filestore` | the `app-files` volume, via `FILE_STORAGE_DIR` |
| Scheduler | in-process `node-cron` | in-process `node-cron` (same code) |
| Full backfill | `pnpm backfill` / Sync UI | **Sync UI or `pnpm backfill`** |

Override the driver with `DATABASE_DRIVER=pg|neon` when the hostname cannot
settle it — a managed Postgres behind a proxy, say.

**Everything recurring runs inside the app process.** `src/lib/runtime/scheduler.ts`
registers every job — sync, campaign sends, inbound mail, nightly digests,
auto-tasks, backups — and the `/api/cron/*` routes exist so an operator or an
external scheduler can trigger the same work by hand. Adding a job there without
registering it in the heartbeat registry fails the build, so nothing can run
unmonitored.

**A full re-import works from the UI.** It takes 30–40 minutes on a large store,
which is fine here: the server process is long-lived and outlives the request.
Set `SYNC_FULL_DISABLED=1` to refuse it, which is only wanted on a host that
imposes a request time limit.

---

# A. Coolify

## 1. Create the application

In Coolify: **+ New → Application → Docker Compose**, point it at this
repository, and select `docker-compose.yml`. Coolify builds the image from the
`Dockerfile` and manages both services.

The compose file defines two: `app` (this CRM) and `db` (Postgres 17 with a
named volume). Port 3000 is exposed to Coolify's proxy, not to the host.

## 2. Set the environment

In **Coolify → your app → Environment Variables**. The compose file fails fast
if either required value is missing, rather than booting a broken server.

| Variable | Required | Value |
|---|---|---|
| `POSTGRES_PASSWORD` | **yes** | `openssl rand -hex 24` — the database password |
| `AUTH_SECRET` | **yes** | `openssl rand -hex 32` — signs session cookies, encrypts stored credentials |
| `CRON_SECRET` | strongly | `openssl rand -hex 32` — authenticates `/api/cron` |
| `APP_URL` | strongly | your public URL, no trailing slash, e.g. `https://crm.example.com` |
| `POSTGRES_USER` / `POSTGRES_DB` | no | both default to `roveki` |
| `DATABASE_POOL_MAX` | no | Postgres connections per app instance, default `10` |
| `REDIS_MAXMEMORY` | no | cache ceiling before LRU eviction, default `256mb` |
| `TZ` | no | defaults to `Europe/London` |

Optional integrations, each hidden rather than broken when absent:
`RESEND_API_KEY` + `NOTIFY_FROM` (digest email), `ANTHROPIC_API_KEY` (AI
summaries). Store credentials are better entered in **Settings → Connectors**
in the running app, where they are encrypted at rest.

> `APP_URL` has no fallback. Nothing infers the public URL
> on Coolify, so leaving it unset makes every absolute URL the app builds an
> empty string — dashboard links in outbound email, Twilio status callbacks,
> and the embed, tracking and download URLs the WordPress plugin reads.

> `AUTH_SECRET` is not rotatable in place. It encrypts mailbox passwords, MFA
> secrets and Google tokens; changing it logs everyone out **and** makes those
> stored secrets permanently undecryptable. Generate it once and keep it.

## 2b. What the three services do

| Service | Published | State | Purpose |
|---|---|---|---|
| `app` | yes, port 3000 | none | Next standalone server, non-root |
| `db` | no | `postgres-data` volume | Postgres 17 |
| `redis` | no | none | rate limits, presence, query cache |

Only the app is reachable from outside. Postgres and Redis sit on the compose
network with no published port, which is the boundary that lets Redis run
without a password.

**Redis is optional in the code and worth having anyway.** Rate limiting, the
Live presence view and the query cache each fall back to a per-process memory
store when `REDIS_URL` is unset, so the app runs fine without it. But that
fallback empties on every restart, and with more than one replica each replica
enforces its own login rate limit — so an attacker gets one budget per replica
rather than one in total.

It stores nothing that needs to survive a restart, so the container has no
volume and both RDB snapshots and the append-only log are switched off. That
removes the fork-and-write pauses and the disk entirely. A restart simply starts
a fresh window, which is what the memory fallback does anyway.

**Postgres gets 256MB of shared memory.** Docker's default is 64MB, and Postgres
puts parallel-query workers there. This app's analytics are raw SQL with window
functions and CTEs over roughly 110k orders, which is exactly the shape the
planner parallelises, so at the default those queries fail intermittently with
*could not resize shared memory segment* — an error that reads like a bug in the
query rather than a container setting.

**Logs are rotated** at 10MB across a few files per service. Unbounded container
logs are the usual way a self-hosted box fills its disk: quietly, weeks later,
taking the database down with it.

## 2c. Janus, the brain (optional fourth service)

Janus is Roveki's inside brain. It is not in `docker-compose.yml`: it needs a
language-model key to do anything, so adding it is a step you take, with the
overlay file `docker-compose.janus.yml`. The values it needs, the first-start
checks and how to update it on its own are in `deploy/janus/README.md`.

Without it Roveki runs exactly as before. The Janus screens say that no key has
been generated yet.

## 3. Deploy

**The build needs ~4GB of memory.** Compiling Next with this many routes is the
peak; a builder with less is killed with exit 137 and no error text, which looks
like a hang rather than an out-of-memory. If your Coolify host is small, either
give it swap or build the image elsewhere and push it to a registry — no flag
makes the compile fit in 2GB. The *running* container is far lighter; it is only
the build that is hungry.

Press **Deploy**. On boot the container applies migrations before it opens its
port, so Coolify cannot route traffic at a half-migrated schema. If a migration
fails the container exits non-zero and your previous version keeps serving.

Then attach your domain in Coolify and let it issue the certificate.

## 4. Create the first admin

Login is required on every route, so make an account:

```bash
docker compose exec app node -e "process.exit(0)"   # confirm the app container is up
```

User creation runs through the CLI script, which needs the TypeScript sources
the production image deliberately omits. Run it from a checkout with
`DATABASE_URL` pointed at the same database:

```bash
DATABASE_URL='postgres://roveki:PASSWORD@YOUR_HOST:5432/roveki' \
  pnpm user:create --email you@example.com --password 'strong-password' \
                   --role admin --name 'Your Name'
```

To reach the container's Postgres from outside, publish 5432 temporarily or use
`docker compose exec db psql -U roveki`. Everyone else is managed in the app:
**System → Users**.

## 5. Scheduling

**Nothing to configure.** Every recurring job runs inside the app process, on
the schedule declared in `src/lib/runtime/scheduler.ts`:

| Frequency | Job | Does |
|---|---|---|
| `0 */6 * * *` | sync | Incremental Woo sync → recompute → segments. Override with `SYNC_CRON`. |
| `*/5 * * * *` | campaigns | Send due campaign batches, advance event-triggered automations |
| `*/10 * * * *` | inbound mail | Pull new mailbox messages into Conversations |
| `0 2 * * *` | nightly | Task/reorder digests, full automation enrolment, Omnisend mirror |
| `0 7 * * *` | auto-tasks | Generate follow-up tasks |
| `30 3,9,15,21` | backup | Drive backup: weekly full, 6-hourly incremental, plus the file copy |

A job that is still running when its next tick arrives skips that tick, and each
run records a heartbeat visible on **Super Admin → App health**, which turns red
when one stops. `DISABLE_SCHEDULER=1` turns the lot off.

The `/api/cron/*` routes still exist and run the same work, for triggering a job
by hand or from an external scheduler:

```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://your-crm/api/cron
```

`-f` matters: without it curl exits 0 on a 500 and a failing job looks healthy.

## 6. Backups

The `postgres-data` volume is the only stateful thing here — everything else is
rebuilt on deploy, so that volume **is** the backup surface. Coolify can back up
a Postgres service on a schedule to S3-compatible storage; configure it, and
test a restore before you need one.

This replaces what Neon's point-in-time restore used to give you. A container
Postgres has no PITR unless you set up WAL archiving yourself. If you would
rather not own that, point `DATABASE_URL` at Supabase or Neon and delete the
`db` service — see below.

## 7. Using managed Postgres instead

Delete the `db` service, its `depends_on` block, and the `postgres-data` volume
from `docker-compose.yml`, then set `DATABASE_URL`:

- **Supabase** — Project Settings → Database → Connection string. Use the
  session pooler (port `5432`) rather than the transaction pooler (`6543`);
  migrations need a session that survives more than one statement.
- **Neon** — the HTTP driver is selected automatically from the `.neon.tech`
  hostname.
- **Anything else** — a normal `postgres://` URL.

TLS is inferred: a bare hostname like `db` gets none, a public hostname gets
TLS with verification off, because managed providers present CAs a slim Alpine
image does not carry. Override with `?sslmode=disable`, `require`, or
`verify-full` (that last one needs a CA bundle mounted into the image).

---

# B. Another host

Nothing here is Coolify-specific: it is a Docker Compose file and a long-running
Node process. Any host that can run the compose file will do.

Two things a host must provide, or the app degrades rather than breaks:

- **A persistent volume for `FILE_STORAGE_DIR`.** Without it, file storage stays
  off and uploads answer "not set up" — deliberate, because writing into the
  container would lose every document on the next deploy.
- **No hard request time limit**, if you want full re-imports from the UI. Where
  there is one, set `SYNC_FULL_DISABLED=1` and run `pnpm backfill` from a machine
  instead. Incremental sync and **Sync now** are unaffected either way.

---

# Security

- WooCommerce access is **read-only** — GET only, machine-enforced.
- Omnisend pushes never alter subscription or consent, and the write switch is
  off until an admin enables it.
- Secrets live in the Coolify environment or `.env.local` — never in git.
  `.env*`, `.pgdata` and `.filestore` are gitignored, and
  `.dockerignore` keeps them out of image layers.
- Postgres is not published to the host in `docker-compose.yml`. Reach it with
  `docker compose exec`, rather than opening 5432 to the internet.
