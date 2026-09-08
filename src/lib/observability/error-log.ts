import { AsyncLocalStorage } from "node:async_hooks";
import { lt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { errorLogs } from "@/db/schema";
import { fingerprintError } from "@/lib/observability/error-fingerprint";
import { currentContext } from "@/lib/observability/context";
import { maybeAlertNewError } from "@/lib/observability/error-alerts";
import pkg from "../../../package.json";

/** The running app version — every push bumps it (ADR 0018), so first/last
 * release on an error row pinpoints which release introduced/still has it. */
const RELEASE = pkg.version;

/**
 * Central error log (Super Admin → Errors). Everything here is best-effort by
 * design: logging an error must never throw, loop, or slow the request that
 * triggered it. Rows are deduplicated by fingerprint — a repeat bumps `count`
 * and `lastSeenAt` instead of inserting, and a repeat of a `resolved` error
 * reopens it as `new` so regressions resurface.
 */

export type ErrorSource = "server" | "console" | "cron" | "client";

export interface ErrorReport {
  source: ErrorSource;
  message: string;
  level?: "error" | "fatal";
  stack?: string | null;
  page?: string | null;
  method?: string | null;
  userId?: number | null;
  userAgent?: string | null;
  meta?: Record<string, unknown> | null;
  /** Correlation id; when absent, adopted from the ambient request context. */
  requestId?: string | null;
  /** Trail of client events before the error (sanitized + capped here). */
  breadcrumbs?: unknown[] | null;
}

export interface Breadcrumb {
  t: number; // epoch ms
  type: string;
  msg: string;
}

/** Coerce untrusted breadcrumb input into a bounded, typed trail. */
export function sanitizeBreadcrumbs(input: unknown): Breadcrumb[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const out: Breadcrumb[] = [];
  for (const raw of input.slice(-20)) {
    if (!raw || typeof raw !== "object") continue;
    const b = raw as Record<string, unknown>;
    const t = typeof b.t === "number" && Number.isFinite(b.t) ? b.t : 0;
    const type = String(b.type ?? "").slice(0, 16);
    const msg = String(b.msg ?? "").slice(0, 200);
    if (!type || !msg) continue;
    out.push({ t, type, msg });
  }
  return out.length ? out : null;
}

/** Last-resort output that cannot re-enter the patched console.error. */
function rawLog(msg: string) {
  try {
    process.stderr.write(`[error-log] ${msg}\n`);
  } catch {
    /* nothing left to do */
  }
}

/** Write (or fold) one error into the log. Swallows every failure. */
export async function logError(report: ErrorReport): Promise<void> {
  try {
    const message = String(report.message ?? "").slice(0, 1000);
    if (!message.trim()) return;
    const stack = typeof report.stack === "string" ? report.stack.slice(0, 8000) : null;

    // Correlate with the request that raised it: fill whatever the report didn't
    // carry from the ambient request context (proxy-stamped x-request-id, auth'd
    // user, path/method) so every capture path gets correlation for free.
    const ctx = currentContext();
    // A browser-reported ("client") error arrives via a POST to /api/errors/report,
    // so the ambient context describes THAT request — not the action that failed in
    // the browser. Adopting its request id / path / method would mis-correlate the
    // row to the inert report handler (the id a log search would land on isn't the
    // failure). Only the authenticated user id is genuinely the same; take the rest
    // solely from the client's own report (its breadcrumbs already carry the real
    // server rid of any failed fetch).
    const fromReportHandler = report.source === "client";
    const ambient = <T>(v: T | undefined | null): T | null => (fromReportHandler ? null : (v ?? null));
    const requestId = report.requestId ?? ambient(ctx?.requestId);
    let meta = report.meta ?? null;
    if (requestId) meta = { requestId, ...(meta ?? {}) };
    if (meta && JSON.stringify(meta).length > 2000) meta = { truncated: true, requestId };
    const userId = report.userId ?? ctx?.userId ?? null;
    const page = report.page ?? ambient(ctx?.path);
    const method = report.method ?? ambient(ctx?.method);
    const breadcrumbs = sanitizeBreadcrumbs(report.breadcrumbs);

    const db = await getDb();
    const inserted = await db
      .insert(errorLogs)
      .values({
        fingerprint: fingerprintError({ source: report.source, message, stack }),
        source: report.source,
        level: report.level ?? "error",
        message,
        stack,
        page: page?.slice(0, 300) ?? null,
        method: method?.slice(0, 10) ?? null,
        userId,
        userAgent: report.userAgent?.slice(0, 300) ?? null,
        meta,
        requestId,
        breadcrumbs,
        firstRelease: RELEASE,
        lastRelease: RELEASE,
      })
      .onConflictDoUpdate({
        target: [errorLogs.projectId, errorLogs.fingerprint],
        set: {
          count: sql`${errorLogs.count} + 1`,
          lastSeenAt: new Date(),
          // Keep the latest concrete occurrence, but never erase detail with a
          // sparser repeat (a stackless report must not blank a good stack).
          message,
          stack: sql`coalesce(excluded.stack, ${errorLogs.stack})`,
          page: sql`coalesce(excluded.page, ${errorLogs.page})`,
          method: sql`coalesce(excluded.method, ${errorLogs.method})`,
          userId: sql`coalesce(excluded.user_id, ${errorLogs.userId})`,
          userAgent: sql`coalesce(excluded.user_agent, ${errorLogs.userAgent})`,
          meta: sql`coalesce(excluded.meta, ${errorLogs.meta})`,
          requestId: sql`coalesce(excluded.request_id, ${errorLogs.requestId})`,
          breadcrumbs: sql`coalesce(excluded.breadcrumbs, ${errorLogs.breadcrumbs})`,
          // firstRelease is deliberately NOT updated — it pins the release that
          // introduced the defect; lastRelease tracks where it still occurs, so
          // "fixed in X but back in Y" is visible at a glance.
          lastRelease: RELEASE,
          firstRelease: sql`coalesce(${errorLogs.firstRelease}, excluded.first_release)`,
          level: sql`case when excluded.level = 'fatal' then 'fatal' else ${errorLogs.level} end`,
          status: sql`case when ${errorLogs.status} = 'resolved' then 'new' else ${errorLogs.status} end`,
        },
      })
      .returning({ count: errorLogs.count, level: errorLogs.level });

    // Alert stage: a NEW fingerprint (count 1) pings the admins — folds stay
    // quiet. Awaited (serverless would drop a floating promise) but internally
    // throttled, loop-guarded and swallow-all, so it can never fail the log.
    const row = inserted[0];
    if (row) {
      await maybeAlertNewError({
        count: Number(row.count),
        level: String(row.level),
        message,
        source: report.source,
      });
    }
  } catch (err) {
    rawLog(`write failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/* ------------------------------------------------------------------ */
/* Server-wide console.error capture (installed from instrumentation)  */
/* ------------------------------------------------------------------ */

let installed = false;
/** Marks the async scope of a capture in progress, so a console.error raised
 * BY the capture can't re-enter — while concurrent, unrelated errors still get
 * captured normally. A plain boolean here would suppress the whole process for
 * the duration of every write. */
const captureDepth = new AsyncLocalStorage<boolean>();
// Token bucket: an error storm (hot loop, poison cron) must not hammer the DB.
const bucket = { count: 0, resetAt: 0 };

function allowWrite(): boolean {
  const now = Date.now();
  if (now > bucket.resetAt) {
    bucket.resetAt = now + 60_000;
    bucket.count = 0;
  }
  return ++bucket.count <= 30;
}

export function argsToReport(args: unknown[]): ErrorReport | null {
  const err = args.find((a): a is Error => a instanceof Error);
  const text = args
    .filter((a) => !(a instanceof Error))
    .map((a) => (typeof a === "string" ? a : safeStringify(a)))
    .join(" ")
    .trim();
  const message = [text, err?.message].filter(Boolean).join(" ").trim();
  if (!message) return null;
  // React/Next dev warnings are console.error'd but aren't app failures.
  if (message.startsWith("Warning:")) return null;
  // Node process warnings (`(node:123) ExperimentalWarning: …`, deprecation
  // notices) are runtime notices, not app failures — one ExperimentalWarning was
  // folding thousands of times and drowning the log. The error log is for
  // failures; these belong in stderr only.
  if (/^\(node:\d+\)\s/.test(message) || /\b(?:Experimental|Deprecation)Warning\b/.test(message)) return null;
  const fatal = message.startsWith("[uncaughtException]") || message.startsWith("[unhandledRejection]");
  return {
    source: message.startsWith("[cron") ? "cron" : "console",
    level: fatal ? "fatal" : "error",
    message,
    stack: err?.stack ?? null,
  };
}

function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v)?.slice(0, 300) ?? String(v);
  } catch {
    return String(v);
  }
}

/**
 * Patch console.error so every server-side `console.error("[x] failed:", err)`
 * — the app's universal catch-block idiom — also lands in the error log,
 * without touching the call sites. Re-entrancy-guarded and rate-limited;
 * `logError` itself never calls console.error, so no loop is possible.
 */
export function installConsoleErrorCapture() {
  if (installed) return;
  installed = true;
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    original(...args);
    // Re-entrancy is scoped to THIS capture's own async work, not global. A
    // module-wide flag held across the write meant that while one error was
    // being persisted (DB write + admin lookup + web-push fan-out — easily
    // seconds), every OTHER error raised concurrently was dropped from the log
    // entirely. That silenced errors exactly during the bursts the log exists to
    // explain. The token bucket below remains the loop bound.
    if (captureDepth.getStore()) return;
    try {
      const report = argsToReport(args);
      if (report && allowWrite()) {
        // Run the write inside the marked scope, so anything IT logs (a DB
        // driver's own console.error, say) is suppressed while unrelated
        // requests keep capturing normally.
        void captureDepth.run(true, () => logError(report));
      }
    } catch {
      /* capture must never break logging */
    }
  };
}

/* ------------------------------------------------------------------ */
/* Uncaught server errors (instrumentation onRequestError)             */
/* ------------------------------------------------------------------ */

export async function recordRequestError(
  err: unknown,
  request: { path: string; method: string; headers: { [key: string]: string | string[] | undefined } },
  context: { routerKind: string; routePath: string; routeType: string },
): Promise<void> {
  const e = err as (Error & { digest?: string }) | undefined;
  const ua = request.headers["user-agent"];
  await logError({
    source: "server",
    level: "fatal", // uncaught: the request died with a 500 / broken render
    message: e?.message ? String(e.message) : String(err),
    stack: e?.stack ?? null,
    page: request.path?.split("?")[0] ?? null,
    method: request.method ?? null,
    userAgent: Array.isArray(ua) ? ua[0] : (ua ?? null),
    meta: { digest: e?.digest, routePath: context.routePath, routeType: context.routeType },
  });
}

/* ------------------------------------------------------------------ */
/* Retention                                                            */
/* ------------------------------------------------------------------ */

/** Daily-cron hygiene: resolved rows go after 30 days, everything after 90. */
export async function purgeErrorLogs(): Promise<{ purged: number }> {
  const db = await getDb();
  const resolvedCutoff = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const hardCutoff = new Date(Date.now() - 90 * 24 * 3600 * 1000);
  const a = await db
    .delete(errorLogs)
    .where(sql`${errorLogs.status} = 'resolved' and ${errorLogs.lastSeenAt} < ${resolvedCutoff}`)
    .returning({ id: errorLogs.id });
  const b = await db.delete(errorLogs).where(lt(errorLogs.lastSeenAt, hardCutoff)).returning({ id: errorLogs.id });
  return { purged: a.length + b.length };
}
