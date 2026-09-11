import Link from "next/link";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { CountStrip, Panel } from "@/components/briefing/primitives";
import { MiniTable } from "@/components/briefing/rows";
import { Notice } from "@/components/briefing/notices";
import { Chip } from "@/components/briefing/chips";
import { TONE_TEXT, type Tone } from "@/components/briefing/tone";
import type { JobHealth, JobStatus } from "@/lib/observability/heartbeat";
import { cronHealth, dataHealth, type DataHealth } from "@/lib/observability/server-info";
import { derivedDataAgeMs, MAX_RECOMPUTE_GAP_MS } from "@/lib/analytics/recompute-queue";
import {
  REBUILD_QUEUE_WARN_MS,
  healthVerdict,
  humanAge,
  listPhrase,
  rebuildState,
  windowPhrase,
} from "@/lib/observability/health-copy";
import { formatNumber, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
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
 *
 * The redesign added the second half of the answer: the BLAST RADIUS. A badge
 * that says "overdue" tells an admin a cron is unhappy; it does not tell them
 * that the figures on Analytics are therefore stale, which is the only part
 * anyone downstream can feel. That sentence is computed in
 * `@/lib/observability/health-copy` from the registry's own `label`/`affects`
 * (ADR 0016 — narrated, never hand-written per render, never an AI call), so it
 * names the job that actually broke instead of the one the old hardcoded
 * paragraph always blamed.
 *
 * Everything above the fold is server-rendered. `PredictionAccuracyPanel` is
 * the one client boundary on the page and it stays the only one.
 */

/** The four job states in the shared tone vocabulary, each able to say what it
 *  means on hover — a coloured pill that cannot explain itself is decoration
 *  (ADR 0011). */
const STATUS: Record<JobStatus, { label: string; tone: Tone; why: string }> = {
  ok: {
    label: "Healthy",
    tone: "ok",
    why: "A success was recorded within this job's own schedule.",
  },
  late: {
    label: "Overdue",
    tone: "risk",
    why: "No success recorded for longer than one missed run plus half an interval.",
  },
  failing: {
    label: "Failing",
    tone: "risk",
    why: "It ran and did not succeed — the consecutive-failure count is above zero, which is reported immediately rather than after the grace window.",
  },
  never: {
    label: "Never completed",
    tone: "warn",
    why: "No success has ever been recorded. Its age counts from when the job was registered, so absence ages into an alarm on the same schedule.",
  },
};

/** Worst first, then registry order — so the job the verdict names is the first
 *  row a reader lands on. `sort` is stable, which is what preserves the order
 *  within each rank. */
const SEVERITY: Record<JobStatus, number> = { never: 0, failing: 1, late: 2, ok: 3 };

/** What `dataHealth()` degrades to when it cannot be read at all. Its own parts
 *  are already best-effort; this is the outer guard, so a broken pipeline page
 *  never becomes a broken page. */
const NO_DATA_HEALTH: DataHealth = {
  behindMs: 0,
  lastRecomputeAt: null,
  lastSyncAt: null,
  lastSyncStatus: null,
  backlog: 0,
  backlogDeadLettered: 0,
  locks: [],
};

function statusCell(job: JobHealth) {
  const s = STATUS[job.status];
  return (
    <div className="flex flex-col items-end gap-[3px]">
      <Chip tone={s.tone} why={s.why}>
        {s.label}
      </Chip>
      {job.consecutiveFailures > 0 ? (
        <span className={cn("text-[11px] font-bold tabular-nums", TONE_TEXT.risk)}>
          {job.consecutiveFailures} failure{job.consecutiveFailures === 1 ? "" : "s"} in a row
        </span>
      ) : null}
      {job.overdue ? (
        <span className="text-[11px] tabular-nums">
          {humanAge(job.staleSeconds)} since {job.lastSuccessAt ? "its last success" : "it was registered"}
        </span>
      ) : null}
      {job.lastError ? (
        <span className="max-w-[190px] truncate text-[10.5px]" title={job.lastError}>
          {job.lastError}
        </span>
      ) : null}
    </div>
  );
}

export default async function HealthPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <Notice tone="neutral" lead="Restricted.">
        App health is an admin screen: it reports on scheduled jobs, the database and the push backlog.
      </Notice>
    );
  }

  // Every read degrades rather than throwing. This is the page an admin opens
  // when things are broken, so it is the last page that may 500 on a bad query
  // — `cronHealth()` already wraps `jobHealth()` for exactly this reason.
  const [jobs, data, rebuildAgeMs] = await Promise.all([
    cronHealth(),
    dataHealth().catch(() => NO_DATA_HEALTH),
    derivedDataAgeMs().catch(() => Number.NaN),
  ]);

  const verdict = healthVerdict({
    jobs,
    rebuildAgeMs,
    maxRebuildGapMs: MAX_RECOMPUTE_GAP_MS,
    deadLetteredPushes: data.backlogDeadLettered,
  });
  const rebuild = rebuildState(rebuildAgeMs, MAX_RECOMPUTE_GAP_MS);
  // Named, not shadowing the DOM global — this page is server-only but the
  // name would still read as `window` to anyone skimming it.
  const rebuildWindow = windowPhrase(MAX_RECOMPUTE_GAP_MS);
  const sorted = [...jobs].sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status]);

  const rebuiltValue =
    rebuild === "never" ? "Never" : rebuild === "unreadable" ? "Unknown" : `${humanAge(rebuildAgeMs / 1000)} ago`;
  const rebuiltHint =
    rebuild === "never"
      ? "Nothing in customer_metrics at all — which is also how a store with no customers yet reads."
      : rebuild === "unreadable"
        ? "The rebuild timestamp could not be read, so nothing here can vouch for the derived figures."
        : rebuild === "stale"
          ? `Past the ${rebuildWindow} window, so every derived figure in the app is at least this old.`
          : `Inside the ${rebuildWindow} window. Analytics, AI Insights and Store Pulse all read these figures.`;

  const queueBehind = data.behindMs > 0;
  const queueStuck = data.behindMs > REBUILD_QUEUE_WARN_MS;

  return (
    <div className="space-y-4">
      <PageHeader
        title="App health"
        description={
          <>
            Whether the scheduled work this app depends on is actually{" "}
            <strong className="font-bold text-foreground">finishing</strong>. Every badge comes from a recorded success
            compared against that job&apos;s own schedule — not from whether something started.
          </>
        }
      />

      {/* The one answer, with what a failure takes down with it. Both the
          wording and the emphasis come from the tested copy module. */}
      <Notice tone={verdict.tone} lead={verdict.pill}>
        {verdict.body.map((part, i) =>
          part.strong ? (
            <strong key={i} className="font-bold text-foreground">
              {part.text}
            </strong>
          ) : (
            <span key={i}>{part.text}</span>
          ),
        )}
      </Notice>

      <CountStrip
        cols={4}
        cells={[
          {
            key: "rebuilt",
            label: "Customer figures rebuilt",
            value: rebuiltValue,
            tone: rebuild === "current" ? undefined : rebuild === "unreadable" ? "warn" : "risk",
            hint: rebuiltHint,
          },
          {
            key: "queued",
            label: "Rebuild work queued",
            value: queueBehind ? `${humanAge(data.behindMs / 1000)} behind` : "Nothing pending",
            tone: queueStuck ? "warn" : undefined,
            hint: queueStuck
              ? "The oldest write still waiting to be folded in. The 5-minute catch-up tick has not cleared it in three attempts."
              : queueBehind
                ? "The oldest write still waiting to be folded into the figures. The 5-minute catch-up tick clears this."
                : "Every recorded write is already reflected in the customer figures.",
          },
          {
            key: "pushes",
            label: "Order pushes queued",
            value:
              data.backlog === 0 ? (
                "None"
              ) : (
                <>
                  {formatNumber(data.backlog)}{" "}
                  <span
                    className={cn(
                      "text-[11.5px] font-bold",
                      data.backlogDeadLettered > 0 ? TONE_TEXT.risk : "text-muted-foreground",
                    )}
                  >
                    · {data.backlogDeadLettered > 0 ? `${formatNumber(data.backlogDeadLettered)} stuck` : "none stuck"}
                  </span>
                </>
              ),
            tone: data.backlogDeadLettered > 0 ? "risk" : undefined,
            hint:
              data.backlog === 0
                ? "No order draft is waiting to reach the store. Pushes only exist at all while an admin has the command channel switched on."
                : "Order drafts waiting for the WordPress command channel. One that has tried ten times has given up and will not retry.",
          },
          {
            key: "locks",
            label: "Locks held",
            value: data.locks.length ? (
              <span className="text-[13px] leading-[1.3]">{data.locks.map((l) => l.key).join(", ")}</span>
            ) : (
              "None"
            ),
            hint: data.locks.length
              ? "A sync or recompute is in flight. Order pushes defer while the write lock is held, so a lock that never clears stops them."
              : "No sync or recompute is holding the write lock right now.",
          },
        ]}
      />

      <Panel
        title="Scheduled jobs"
        caption={
          <>
            Last <strong className="font-bold text-foreground">success</strong>, not last start. A job is overdue once
            it has gone half again its own interval without completing.
          </>
        }
      >
        <MiniTable
          columns={[
            { key: "job", label: "Job" },
            { key: "schedule", label: "Schedule", width: "116px" },
            { key: "last", label: "Last success", width: "150px" },
            { key: "status", label: "Status", align: "right", width: "190px" },
          ]}
          empty="The heartbeat table could not be read, so no job can report in. Five jobs are scheduled; until this table fills, nothing on this screen is evidence of anything."
          rows={sorted.map((job) => ({
            key: job.path,
            cells: [
              <div key="job">
                <div className="font-mono text-[11.5px] font-normal text-foreground">{job.path}</div>
                <div className="mt-[2px] text-[11.5px] font-normal leading-[1.4] text-muted-foreground">{job.what}</div>
                <div className="mt-[2px] text-[11px] font-normal leading-[1.4] text-muted-foreground">
                  Stops: {listPhrase(job.affects)}
                </div>
              </div>,
              <span key="schedule" className="font-mono text-[11px] whitespace-nowrap">
                {job.schedule}
              </span>,
              <span key="last" className="whitespace-nowrap">
                {job.lastSuccessAt ? formatRelative(job.lastSuccessAt) : <span className="opacity-70">never</span>}
                {job.lastDurationMs != null ? (
                  <span className="ml-1 text-[11px] tabular-nums opacity-70">
                    ({Math.round(job.lastDurationMs / 100) / 10}s)
                  </span>
                ) : null}
              </span>,
              statusCell(job),
            ],
          }))}
        />

        {/* Full-bleed footer band: the rule this table is judged by on the left,
            the two places a failure is followed up on the right. */}
        <div className="-mx-4 -mb-4 mt-3.5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1.5 rounded-b-[10px] border-t bg-muted/30 px-4 py-2.5 text-[11.5px] leading-[1.5] text-muted-foreground">
          <span className="min-w-0">
            A job that has never succeeded ages into red rather than being excused. Admins also get a bell notification
            and a line in the daily digest, so nothing here has to be watched.
          </span>
          <span className="min-w-0">
            Hosting &amp; costs →{" "}
            <Link href="/admin/server" className="font-bold text-foreground hover:underline">
              Server &amp; app
            </Link>{" "}
            · exceptions →{" "}
            <Link href="/admin/errors" className="font-bold text-foreground hover:underline">
              Errors
            </Link>
          </span>
        </div>
      </Panel>

      <Panel
        title="Are the forecasts any good?"
        caption="The app predicts a reorder date, a churn risk and a 12-month value for every customer, and those numbers decide who gets chased. Until now nothing ever checked them against what actually happened — the same problem as a green badge that cannot go red. This grades them: every prediction is replayed against the order history, and every new one is written down so it can be judged when its time comes."
      >
        <PredictionAccuracyPanel />
      </Panel>
    </div>
  );
}
