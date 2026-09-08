import { and, desc, eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getClient, getDb } from "@/db";
import { errorLogs, users } from "@/db/schema";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { ErrorLogPanel, type ErrorLogItem } from "@/components/admin/error-log-panel";

export const dynamic = "force-dynamic";

const STATUSES = ["new", "seen", "resolved"] as const;
const SOURCES = ["server", "console", "cron", "client"] as const;

/** Super Admin → Errors: every captured application error — uncaught server
 * crashes, server console.error calls, cron failures and browser errors —
 * deduplicated by fingerprint and triaged new → seen → resolved. Now with
 * search, a fatal filter, a 30-day activity trend, and per-error detail
 * (breadcrumb trail, correlation id, first/last release). */
export default async function AdminErrorsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; source?: string; q?: string; level?: string }>;
}) {
  const me = await requirePageUser();
  if (me.role !== "admin") redirect("/");

  const sp = await searchParams;
  const status = STATUSES.includes(sp.status as (typeof STATUSES)[number]) ? sp.status! : null;
  const source = SOURCES.includes(sp.source as (typeof SOURCES)[number]) ? sp.source! : null;
  const q = (sp.q ?? "").trim().slice(0, 120) || null;
  const level = sp.level === "fatal" ? "fatal" : null;

  const db = await getDb();
  const conds = [];
  if (status) conds.push(eq(errorLogs.status, status));
  if (source) conds.push(eq(errorLogs.source, source));
  if (level) conds.push(eq(errorLogs.level, level));
  if (q) conds.push(sql`${errorLogs.message} ilike ${"%" + q + "%"}`);

  const [rows, statusCounts, sourceCounts, fatalRow, trend] = await Promise.all([
    db
      .select({
        id: errorLogs.id,
        source: errorLogs.source,
        level: errorLogs.level,
        message: errorLogs.message,
        stack: errorLogs.stack,
        page: errorLogs.page,
        method: errorLogs.method,
        userAgent: errorLogs.userAgent,
        meta: errorLogs.meta,
        requestId: errorLogs.requestId,
        breadcrumbs: errorLogs.breadcrumbs,
        firstRelease: errorLogs.firstRelease,
        lastRelease: errorLogs.lastRelease,
        count: errorLogs.count,
        status: errorLogs.status,
        firstSeenAt: errorLogs.firstSeenAt,
        lastSeenAt: errorLogs.lastSeenAt,
        reporter: users.name,
      })
      .from(errorLogs)
      .leftJoin(users, eq(users.id, errorLogs.userId))
      .where(conds.length ? and(...conds) : undefined)
      // Unresolved first, then most recently seen — the triage queue order.
      .orderBy(sql`case ${errorLogs.status} when 'new' then 0 when 'seen' then 1 else 2 end`, desc(errorLogs.lastSeenAt))
      .limit(200),
    db
      .select({ status: errorLogs.status, n: sql<number>`count(*)::int` })
      .from(errorLogs)
      .groupBy(errorLogs.status),
    db
      .select({ source: errorLogs.source, n: sql<number>`count(*)::int` })
      .from(errorLogs)
      .groupBy(errorLogs.source),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(errorLogs)
      .where(eq(errorLogs.level, "fatal")),
    // Errors ACTIVE per London day over the last 30 days (the log folds
    // repeats, so "distinct errors last seen that day" is the honest trend).
    getClient()
      .query(
        `select to_char(date_trunc('day', last_seen_at at time zone 'Europe/London'), 'Mon DD') x,
                count(*)::int y
           from error_logs
          where last_seen_at > now() - interval '30 days'
          group by date_trunc('day', last_seen_at at time zone 'Europe/London')
          order by date_trunc('day', last_seen_at at time zone 'Europe/London')`,
        [],
      )
      .then((r) => r.rows.map((row) => ({ x: String(row.x), y: Number(row.y ?? 0) })))
      .catch(() => [] as { x: string; y: number }[]),
  ]);

  return (
    <div>
      <PageHeader
        title="Errors"
        description="Every application error in one queue — server crashes, API and cron failures, and browser errors — deduplicated, counted and triaged. Open an error for its breadcrumb trail, request ID and the releases it appeared in."
      />
      <ErrorLogPanel
        items={rows as ErrorLogItem[]}
        statusCounts={statusCounts}
        sourceCounts={sourceCounts}
        fatalCount={fatalRow[0]?.n ?? 0}
        trend={trend}
        activeStatus={status}
        activeSource={source}
        activeLevel={level}
        activeQ={q}
      />
    </div>
  );
}
