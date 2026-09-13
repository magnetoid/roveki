/**
 * Super Admin → Server & app: everything technically load-bearing in one place —
 * hosting/runtime, database size and shape, storage, external services with cost
 * attribution, scheduled jobs, and the app's own structure. Every gatherer is
 * best-effort (returns nulls on failure) so one unavailable source can never
 * 500 the page. Read-only: nothing here mutates anything.
 */
import { getClient, getDb } from "@/db";
import { desc, eq, sql } from "drizzle-orm";
import { backupRuns } from "@/db/schema";
import { getCredentials, getServiceCosts, gatewayEnvAvailable, publicBaseUrl } from "@/lib/settings";
import { PLUGINS, isPluginEnabled } from "@/lib/plugins";
import { CHANGELOG } from "@/lib/changelog";
import pkg from "../../../package.json";
import { fileStorageConfigured, fileStorageRoot } from "@/lib/storage/files";

/* ------------------------------- hosting -------------------------------- */

export interface HostingInfo {
  platform: string;
  environment: string;
  region: string | null;
  nodeVersion: string;
  nextVersion: string;
  appVersion: string;
  commitSha: string | null;
  productionUrl: string | null;
  publicUrl: string | null;
  /** Per-instance, resets on every cold start — a serverless curiosity, not uptime. */
  instanceUptimeSec: number;
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number };
}

export async function hostingInfo(): Promise<HostingInfo> {
  const mem = process.memoryUsage();
  const mb = (n: number) => Math.round(n / 1024 / 1024);
  return {
    platform: "Self-hosted Node (Docker)",
    environment: process.env.NODE_ENV ?? "development",
    region: process.env.APP_REGION ?? null,
    nodeVersion: process.version,
    nextVersion: pkg.dependencies.next,
    appVersion: pkg.version,
    commitSha: (process.env.SOURCE_COMMIT ?? process.env.GIT_COMMIT_SHA)?.slice(0, 7) ?? null,
    productionUrl: process.env.APP_URL ?? null,
    publicUrl: (await publicBaseUrl().catch(() => "")) || null,
    instanceUptimeSec: Math.round(process.uptime()),
    memory: { rssMb: mb(mem.rss), heapUsedMb: mb(mem.heapUsed), heapTotalMb: mb(mem.heapTotal) },
  };
}

/* ------------------------------- database ------------------------------- */

export interface DbStats {
  provider: string;
  postgresVersion: string | null;
  totalSizeBytes: number | null;
  tableCount: number | null;
  migrationsApplied: number | null;
  topTables: { name: string; sizeBytes: number; rows: number }[];
  /**
   * Whether pg_trgm is installed. null = we could not tell.
   *
   * This is the compensating control for a deliberate blind spot in
   * drizzle/0098_index_pack.sql: the trigram indexes are created inside a
   * PL/pgSQL block whose `EXCEPTION WHEN OTHERS` has to be that broad, because a
   * narrower handler would let PGlite's "extension not available" abort the whole
   * migration and take the test suite with it. The cost is that a real failure on
   * Neon — a revoked CREATE privilege, say — is swallowed into a NOTICE nobody
   * reads, and search silently falls back to scanning every row.
   *
   * So the migration cannot report its own success and this has to. Without it
   * there is no signal at all.
   */
  trigramSearch: boolean | null;
}

export async function dbStats(): Promise<DbStats> {
  const c = getClient();
  const out: DbStats = {
    provider: process.env.DATABASE_URL?.includes("neon.tech") ? "Neon Postgres (serverless)" : "PostgreSQL",
    postgresVersion: null,
    totalSizeBytes: null,
    tableCount: null,
    migrationsApplied: null,
    topTables: [],
    trigramSearch: null,
  };
  try {
    const { rows } = await c.query<{ n: number }>(
      `select count(*)::int as n from pg_extension where extname = 'pg_trgm'`,
    );
    out.trigramSearch = (rows[0]?.n ?? 0) > 0;
  } catch {/* best-effort — stays null, which reads as "couldn't tell", not "missing" */}
  try {
    const { rows } = await c.query<{ v: string }>(`select current_setting('server_version') as v`);
    out.postgresVersion = rows[0]?.v ?? null;
  } catch {/* best-effort */}
  try {
    const { rows } = await c.query<{ n: string }>(`select pg_database_size(current_database())::text as n`);
    out.totalSizeBytes = Number(rows[0]?.n) || null;
  } catch {/* best-effort */}
  try {
    const { rows } = await c.query<{ n: number }>(
      `select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
    );
    out.tableCount = rows[0]?.n ?? null;
  } catch {/* best-effort */}
  try {
    const { rows } = await c.query<{ n: number }>(`select count(*)::int as n from drizzle.__drizzle_migrations`);
    out.migrationsApplied = rows[0]?.n ?? null;
  } catch {/* best-effort (schema name differs on PGlite) */}
  try {
    const { rows } = await c.query<{ name: string; size: string; rows: string }>(
      `select c.relname as name,
              pg_total_relation_size(c.oid)::text as size,
              coalesce(s.n_live_tup, 0)::text as rows
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
         left join pg_stat_user_tables s on s.relid = c.oid
        where n.nspname = 'public' and c.relkind = 'r'
        order by pg_total_relation_size(c.oid) desc
        limit 12`,
    );
    out.topTables = rows.map((r) => ({ name: r.name, sizeBytes: Number(r.size) || 0, rows: Number(r.rows) || 0 }));
  } catch {/* best-effort */}
  return out;
}

/* -------------------------------- storage ------------------------------- */

export interface StorageStats {
  blob: { configured: boolean; files: number | null; bytes: number | null; capped: boolean };
  driveBackups: { runs: number; bytes: number; lastFullAt: string | null } | null;
}

/**
 * Files and bytes on the storage volume, walked breadth-first and capped.
 *
 * Two caps, both hard, because this runs on a page render: 5,000 files and
 * 2,000 directories. Either one hit stops the walk and sets `capped`, so the
 * figures read "12,000+" rather than holding the page open. A file count alone
 * would not bound it — a tree that is all directories and no files would keep
 * going — which is the kind of gap the unbudgeted-loop guard exists to catch,
 * and did catch here.
 */
const WALK_MAX_FILES = 5_000;
const WALK_MAX_DIRS = 2_000;

async function walkStore(root: string): Promise<{ files: number; bytes: number; capped: boolean }> {
  const { readdir, stat } = await import("node:fs/promises");
  const { join } = await import("node:path");
  let files = 0;
  let bytes = 0;
  let dirs = 0;
  const queue = [root];
  while (queue.length) {
    if (files >= WALK_MAX_FILES || dirs >= WALK_MAX_DIRS) return { files, bytes, capped: true };
    dirs++;
    const dir = queue.shift()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true, encoding: "utf8" });
    } catch {
      continue; // unreadable or gone mid-walk
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) queue.push(full);
      else {
        files++;
        try {
          bytes += (await stat(full)).size;
        } catch {/* removed mid-walk */}
      }
    }
  }
  return { files, bytes, capped: false };
}

export async function storageStats(): Promise<StorageStats> {
  const root = fileStorageRoot();
  const out: StorageStats = {
    blob: { configured: root !== null, files: null, bytes: null, capped: false },
    driveBackups: null,
  };
  if (root) {
    try {
      const walked = await walkStore(root);
      out.blob.files = walked.files;
      out.blob.bytes = walked.bytes;
      out.blob.capped = walked.capped;
    } catch {/* directory missing until the first upload */}
  }
  try {
    const db = await getDb();
    const [agg] = await db
      .select({ runs: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${backupRuns.sizeBytes}), 0)::bigint` })
      .from(backupRuns)
      .where(eq(backupRuns.status, "done"));
    const [lastFull] = await db
      .select({ at: backupRuns.startedAt })
      .from(backupRuns)
      .where(sql`${backupRuns.status} = 'done' and ${backupRuns.type} = 'full'`)
      .orderBy(desc(backupRuns.startedAt))
      .limit(1);
    out.driveBackups = {
      runs: agg?.runs ?? 0,
      bytes: Number(agg?.bytes ?? 0),
      lastFullAt: lastFull?.at ? new Date(lastFull.at).toISOString() : null,
    };
  } catch {/* best-effort */}
  return out;
}

/* ------------------------------- services ------------------------------- */

export interface ServiceInfo {
  id: string;
  name: string;
  purpose: string;
  configured: boolean;
  pricing: string;
  /** Live spend this month (only where a billing/usage API is readable — Twilio). */
  liveMonthSpend?: { amount: number; currency: string } | null;
}

/** The external-service registry: what the app runs on and what each piece is
 * for. `configured` is resolved live from env/credentials. */
export async function serviceCatalog(): Promise<ServiceInfo[]> {
  const c = await getCredentials();
  const services: ServiceInfo[] = [
    { id: "host", name: "Coolify (self-hosted)", purpose: "Hosting: Docker Compose on the app server — app, Postgres and Redis containers, deploys from GitHub", configured: true, pricing: "The server itself; no per-seat or per-request cost" },
    { id: "postgres", name: "Postgres", purpose: "All CRM data. A container alongside the app, or any external server via DATABASE_URL", configured: true, pricing: "Included in the server" },
    { id: "woocommerce", name: "WooCommerce", purpose: "The connected store — orders/customers/products sync (STRICTLY read-only)", configured: Boolean(c.wooStoreUrl && c.wooConsumerKey), pricing: "Part of the store's own hosting" },
    { id: "twilio", name: "Twilio", purpose: "SMS / WhatsApp / voice calls + transcription", configured: Boolean(c.twilioAccountSid && c.twilioAuthToken), pricing: "Pure usage: per message / per minute" },
    { id: "resend", name: "Resend", purpose: "Transactional + campaign email delivery (fallback to SMTP)", configured: Boolean(c.resendApiKey), pricing: "Free tier, then per-email volume" },
    { id: "smtp", name: "SMTP mailbox (Gmail/iCloud)", purpose: "Shared org mailbox — outbound email + IMAP inbound into the unified inbox", configured: Boolean(c.smtpHost && c.smtpUser), pricing: "Part of the Workspace/mail subscription" },
    { id: "omnisend", name: "Omnisend", purpose: "Marketing-platform enrichment (read) + tag/segment push (never consent)", configured: Boolean(c.omnisendApiKey || c.omnisendReadonlyApiKey), pricing: "Store's existing subscription" },
    { id: "google", name: "Google APIs", purpose: "Drive (backups), Calendar + Tasks two-way sync, Sign-in with Google", configured: Boolean(c.googleServiceAccountJson || c.googleClientId), pricing: "Free within API quotas" },
    { id: "ai", name: "AI (Vercel AI Gateway)", purpose: "Kaisha copilot, summaries, call insights, AI drafts — provider-qualified models via the gateway", configured: Boolean(c.aiGatewayApiKey || c.anthropicApiKey || gatewayEnvAvailable()), pricing: "Per-token usage via gateway credits" },
    { id: "files", name: "File storage", purpose: "Contact documents, brand assets, landing-page images, feedback screenshots — on a mounted volume", configured: fileStorageConfigured(), pricing: "Disk on the server" },
    { id: "upstash", name: "Upstash Redis", purpose: "Cross-instance rate limiting (login lockouts, public endpoints)", configured: Boolean(process.env.UPSTASH_REDIS_REST_URL), pricing: "Free tier, then per-request" },
    { id: "stripe", name: "Stripe", purpose: "Invoices plugin — create + track invoice payment", configured: Boolean(c.stripeSecretKey), pricing: "Per-transaction fees (not a subscription)" },
    { id: "superpayments", name: "Super Payments", purpose: "Payment links plugin", configured: Boolean(c.superSecretKey), pricing: "Per-transaction" },
    { id: "leadfinder", name: "Google Places / Hunter / Companies House", purpose: "Lead Finder enrichment: place search, email discovery, company data", configured: Boolean(c.googleMapsApiKey || c.hunterApiKey || c.companiesHouseApiKey), pricing: "Places per-request after free credit; Hunter plan; Companies House free" },
    { id: "turnstile", name: "Cloudflare Turnstile", purpose: "Bot protection on login + public forms", configured: Boolean(c.turnstileSiteKey), pricing: "Free" },
  ];
  return services;
}

/** Live Twilio spend this month via the Usage Records API — the one provider
 * whose real billing this app can read with the credentials it already holds. */
export async function twilioMonthSpend(): Promise<{ amount: number; currency: string } | null> {
  try {
    const c = await getCredentials();
    if (!c.twilioAccountSid || !c.twilioAuthToken) return null;
    const auth = Buffer.from(`${c.twilioAccountSid}:${c.twilioAuthToken}`).toString("base64");
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${c.twilioAccountSid}/Usage/Records/ThisMonth.json?Category=totalprice`,
      { headers: { Authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(6000) },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { usage_records?: { price?: string; price_unit?: string }[] };
    const rec = json.usage_records?.[0];
    if (!rec) return null;
    return { amount: Number(rec.price) || 0, currency: (rec.price_unit || "usd").toUpperCase() };
  } catch {
    return null;
  }
}

export interface CostSummary {
  /** serviceId → admin-entered monthly estimate. */
  estimates: Record<string, number>;
  twilioLive: { amount: number; currency: string } | null;
  estimatedMonthlyTotal: number;
}

export async function costSummary(): Promise<CostSummary> {
  const [estimates, twilioLive] = await Promise.all([getServiceCosts(), twilioMonthSpend()]);
  const estimatedMonthlyTotal = Object.values(estimates).reduce((a, b) => a + (Number(b) || 0), 0);
  return { estimates, twilioLive, estimatedMonthlyTotal };
}

/* ------------------------------ data health ------------------------------ */

export interface DataHealth {
  /** How long the oldest un-recomputed write has been waiting, in ms. */
  behindMs: number;
  lastRecomputeAt: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  /** Order pushes waiting to be retried, and how many have given up. */
  backlog: number;
  backlogDeadLettered: number;
  /** True while a sync or recompute holds its lock — a long-lived one here is
   * itself the problem, since pushes defer while a sync holds the write lock. */
  locks: { key: string; heldSince: string | null }[];
}

/**
 * Is the data pipeline keeping up? Every number on every screen is derived, so
 * "when did that last actually run" was the one question the admin area couldn't
 * answer — a wedged pipeline was only ever discovered by noticing a wrong figure.
 * Best-effort: each part degrades to a null rather than failing the page.
 */
export async function dataHealth(): Promise<DataHealth> {
  const c = getClient();
  const out: DataHealth = {
    behindMs: 0,
    lastRecomputeAt: null,
    lastSyncAt: null,
    lastSyncStatus: null,
    backlog: 0,
    backlogDeadLettered: 0,
    locks: [],
  };
  try {
    const { rows } = await c.query<{ pending: string | null; success: string | null }>(
      `select last_modified::text as pending, last_synced_at::text as success
         from sync_state where entity = 'recompute'`,
    );
    if (rows[0]?.pending) out.behindMs = Math.max(0, Date.now() - new Date(rows[0].pending).getTime());
    out.lastRecomputeAt = rows[0]?.success ?? null;
  } catch {/* best-effort */}
  try {
    const { rows } = await c.query<{ at: string; status: string }>(
      `select started_at::text as at, status from sync_runs order by started_at desc limit 1`,
    );
    out.lastSyncAt = rows[0]?.at ?? null;
    out.lastSyncStatus = rows[0]?.status ?? null;
  } catch {/* best-effort */}
  try {
    const { rows } = await c.query<{ n: number; dead: number }>(
      `select count(*)::int as n, count(*) filter (where attempts >= 10)::int as dead from woo_push_backlog`,
    );
    out.backlog = Number(rows[0]?.n ?? 0);
    out.backlogDeadLettered = Number(rows[0]?.dead ?? 0);
  } catch {/* best-effort */}
  try {
    // Only locks that are actually HELD. releaseLock doesn't delete the row —
    // it pushes locked_at to 'epoch' so the next acquire wins — and every other
    // reader in db-lock.ts tests liveness against a TTL interval. This one
    // didn't, so after the first ever run the admin pages listed
    // "recompute, woo-sync, omnisend_pull, …" under "Locks held" permanently,
    // on a perfectly idle system. The key space also grows without bound
    // (a per-day digest key, one per pushed segment), so the line only ever got
    // longer. A panel built to answer "is the pipeline wedged" that always says
    // yes is worse than no panel: it makes a genuinely stuck lock invisible.
    //
    // 30 minutes is above the longest real critical section (the recompute's
    // ~15min TTL) and far below anything a released lock could look like.
    const { rows } = await c.query<{ key: string; at: string | null }>(
      `select key, locked_at::text as at from app_locks
        where locked_at > now() - interval '30 minutes' order by key`,
    );
    out.locks = rows.map((r) => ({ key: r.key, heldSince: r.at }));
  } catch {/* best-effort */}
  return out;
}

/* --------------------------------- crons -------------------------------- */

export type { JobHealth as CronJob } from "./heartbeat";

/**
 * Every scheduled job with its real health, read from `job_heartbeats`.
 *
 * This used to assemble liveness from whatever each subsystem happened to write
 * — `sync_runs` for the daily cron, `backup_runs` for backups, the newest
 * inbound email for the mail poller — and it was wrong in three ways at once.
 * Two of the five jobs wrote nothing at all and rendered a permanent "—". The
 * mail poller's signal made a quiet mailbox indistinguishable from a dead
 * poller. And the two it did cover reported the START of a run, so through six
 * nights of a pipeline being killed at the platform time limit this page showed
 * "last run: this morning, status: running" while every figure in the app sat a
 * week stale.
 *
 * Now there is one source, it records SUCCESS, and it knows each job's schedule
 * — so it can answer the question none of the old signals could: should this
 * have run by now?
 */
export async function cronHealth() {
  const { jobHealth } = await import("./heartbeat");
  try {
    return await jobHealth();
  } catch (err) {
    // Never take the admin page down over its own health panel — but say so,
    // rather than rendering an empty table that reads as "no jobs configured".
    console.error("[server-info] cron health unavailable:", err);
    return [];
  }
}

/* ------------------------------ app structure ---------------------------- */

export interface AppStructure {
  version: string;
  releases: number;
  dependencies: number;
  plugins: { id: string; name: string; enabled: boolean }[];
  /** Curated map of the codebase — the source tree isn't on disk on serverless,
   * so this is maintained here (matches the README architecture section). */
  structure: { path: string; what: string }[];
}

export async function appStructure(): Promise<AppStructure> {
  const plugins = await Promise.all(
    PLUGINS.map(async (p) => ({ id: p.id, name: p.name, enabled: await isPluginEnabled(p.id) })),
  );
  return {
    version: pkg.version,
    releases: CHANGELOG.length,
    dependencies: Object.keys(pkg.dependencies).length,
    plugins,
    structure: [
      { path: "src/app/", what: "Next.js 16 App Router — pages + API routes (~135 routes); login enforced by src/proxy.ts" },
      { path: "src/app/api/cron/", what: "Manual triggers for the scheduled jobs (CRON_SECRET-authenticated); the scheduler itself is src/lib/runtime/scheduler.ts" },
      { path: "src/app/api/webhooks/", what: "Inbound Twilio SMS/WhatsApp/voice + Stripe + Super Payments (signature-verified)" },
      { path: "src/lib/woo/", what: "WooCommerce READ-ONLY sync client (charter: no writes, machine-enforced)" },
      { path: "src/lib/analytics/", what: "Recompute pipeline: customer metrics, RFM, replenishment, cohorts, pulse" },
      { path: "src/lib/crm/", what: "Contacts, notes, tasks, calls, consent, inbound matching, GDPR tools" },
      { path: "src/lib/campaigns/ + automation/", what: "Broadcast engine + automation canvas/engine (claim-based, crash-safe)" },
      { path: "src/lib/messaging/", what: "Email (SMTP/Resend) + SMS/WhatsApp/Telegram + IMAP ingest + tracking/unsubscribe" },
      { path: "src/lib/backup/", what: "Drive backups (keyset-paged dumps, checksums, retention) + code backup" },
      { path: "src/db/ + drizzle/", what: "Drizzle ORM schema (~70 tables) + migrations (applied on production deploy)" },
      { path: "src/components/", what: "React components; plugins gate their nav/pages/APIs via isPluginEnabled" },
      { path: "scripts/", what: "Operational CLIs: backup/restore, backfills, user creation, env validation" },
    ],
  };
}
