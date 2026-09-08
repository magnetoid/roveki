import Link from "next/link";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { jobHealth, type JobHealth, type JobStatus } from "@/lib/observability/heartbeat";
import { dataHealth } from "@/lib/observability/server-info";
import { derivedDataAgeMs, MAX_RECOMPUTE_GAP_MS } from "@/lib/analytics/recompute-queue";
import { formatNumber, formatRelative } from "@/lib/format";
import { PredictionAccuracyPanel } from "@/components/admin/prediction-accuracy-panel";

export const dynamic = "force-dynamic";

/**
 * "Is the app actually running?" — one screen, one answer.
 *
 * It exists because that question had no home. Liveness was scattered across
 * `sync_runs`, `backup_runs` and the timestamp of the newest inbound email, all
 * of it reported on a page mostly about hosting and disk usage, and all of it
 * answering "did something start" rather than "did it finish". In August 2026
 * the nightly pipeline was killed at the platform time limit six nights running
 * and every one of those signals looked healthy while every customer figure in
 * the app sat a week stale.
 *
 * So the rule for this page is that a green badge has to mean something: it
 * comes from a recorded SUCCESS compared against the job's own schedule, and a
 * job that has never succeeded ages into a red one rather than being excused.
 */

function humanDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return "—";
  if (seconds < 90) return `${Math.round(seconds)}s`;
  const mins = Math.round(seconds / 60);
  if (mins < 90) return `${mins} min`;
  const hours = Math.round(seconds / 3600);
  if (hours < 48) return `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}

const STATUS_STYLE: Record<JobStatus, { label: string; className: string }> = {
  ok: { label: "Healthy", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  late: { label: "Overdue", className: "bg-red-500/15 text-red-700 dark:text-red-300" },
  failing: { label: "Failing", className: "bg-red-500/15 text-red-700 dark:text-red-300" },
  never: { label: "Never completed", className: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
};

function JobRow({ job }: { job: JobHealth }) {
  const style = STATUS_STYLE[job.status];
  return (
    <TableRow>
      <TableCell className="align-top">
        <div className="font-mono text-xs">{job.path}</div>
        <div className="mt-0.5 max-w-md text-xs text-muted-foreground">{job.what}</div>
      </TableCell>
      <TableCell className="align-top font-mono text-xs whitespace-nowrap">{job.schedule}</TableCell>
      <TableCell className="align-top text-sm whitespace-nowrap">
        {job.lastSuccessAt ? formatRelative(job.lastSuccessAt) : "never"}
        {job.lastDurationMs != null ? (
          <span className="ml-1 text-xs text-muted-foreground tabular-nums">({Math.round(job.lastDurationMs / 100) / 10}s)</span>
        ) : null}
      </TableCell>
      <TableCell className="align-top text-right">
        <Badge className={style.className}>{style.label}</Badge>
        {job.consecutiveFailures > 0 ? (
          <div className="mt-1 text-xs text-red-700 dark:text-red-400 tabular-nums">
            {job.consecutiveFailures} failure{job.consecutiveFailures === 1 ? "" : "s"} in a row
          </div>
        ) : null}
        {job.overdue ? (
          <div className="mt-1 text-xs text-muted-foreground">{humanDuration(job.staleSeconds)} since success</div>
        ) : null}
        {job.lastError ? (
          <div className="mt-1 max-w-xs truncate text-xs text-muted-foreground" title={job.lastError}>
            {job.lastError}
          </div>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

export default async function HealthPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        App health is restricted to admin users.
      </div>
    );
  }

  const [jobs, data, rebuildAgeMs] = await Promise.all([jobHealth(), dataHealth(), derivedDataAgeMs()]);

  const broken = jobs.filter((j) => j.overdue || j.status === "failing");
  const rebuildStale = !(rebuildAgeMs <= MAX_RECOMPUTE_GAP_MS); // NaN/Infinity → stale
  const allWell = broken.length === 0 && !rebuildStale && data.backlogDeadLettered === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="App health"
        description="Whether the scheduled work this app depends on is actually finishing. Every badge below comes from a recorded success compared against that job's own schedule — not from whether something started."
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Right now
            <Badge
              className={
                allWell
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "bg-red-500/15 text-red-700 dark:text-red-300"
              }
            >
              {allWell ? "Everything is running" : `${broken.length + (rebuildStale ? 1 : 0)} problem(s)`}
            </Badge>
          </CardTitle>
          <CardDescription>
            {allWell ? (
              <>Every scheduled job has completed within its schedule, and the customer figures are current.</>
            ) : (
              <>
                Something that should have run has not. Until it does, figures across Analytics, Insights, Store Pulse
                and the dashboard may be out of date — they are all derived from the nightly rebuild.
              </>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <div className="text-xs text-muted-foreground">Customer figures rebuilt</div>
            <div className={`text-sm font-medium ${rebuildStale ? "text-amber-700 dark:text-amber-400" : ""}`}>
              {Number.isFinite(rebuildAgeMs) ? `${humanDuration(rebuildAgeMs / 1000)} ago` : "never"}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Rebuild work queued</div>
            <div className="text-sm font-medium">
              {data.behindMs ? `${Math.round(data.behindMs / 60_000)} min behind` : "Nothing pending"}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Order pushes queued</div>
            <div className="text-sm font-medium">
              {formatNumber(data.backlog)}
              {data.backlogDeadLettered > 0 ? (
                <span className="ml-1 text-amber-700 dark:text-amber-400">
                  ({formatNumber(data.backlogDeadLettered)} stuck)
                </span>
              ) : null}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Locks held</div>
            <div className="text-sm font-medium">
              {data.locks.length ? data.locks.map((l) => l.key).join(", ") : "None"}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Scheduled jobs</CardTitle>
          <CardDescription>
            Last <strong>success</strong>, not last start. A job is overdue once it has gone half again its own interval
            without completing — so a stopped 5-minute cron shows here within about eight minutes, and a missed nightly
            run within a day and a half. Admins also get a bell notification and a line in the daily digest.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Job</TableHead>
                <TableHead>Schedule</TableHead>
                <TableHead>Last success</TableHead>
                <TableHead className="text-right">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.map((j) => (
                <JobRow key={j.path} job={j} />
              ))}
            </TableBody>
          </Table>
          <p className="mt-3 text-xs text-muted-foreground">
            Hosting, database, storage and cost details are on{" "}
            <Link href="/admin/server" className="underline">
              Server &amp; app
            </Link>
            . Captured exceptions are on{" "}
            <Link href="/admin/errors" className="underline">
              Errors
            </Link>
            .
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Are the forecasts any good?</CardTitle>
          <CardDescription>
            The app predicts a reorder date, a churn risk and a 12-month value for every customer, and those numbers
            decide who gets chased. Until now nothing ever checked them against what actually happened — the same
            problem as a green badge that cannot go red. This grades them: every prediction is replayed against the
            order history, and every new one is written down so it can be judged when its time comes.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PredictionAccuracyPanel />
        </CardContent>
      </Card>
    </div>
  );
}
