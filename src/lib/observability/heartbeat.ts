/**
 * "Should this have run by now?" — the one question nothing in this app asked.
 *
 * Run history was scattered across `sync_runs`, `backup_runs`, `sync_state` and
 * `app_locks`, each written by whichever subsystem happened to care, and every
 * one of them answered "did something START". In August 2026 the nightly
 * pipeline was killed at the platform time limit six nights running: each night
 * it opened a `sync_runs` row, so the admin page showed a run from that very
 * morning, and every customer figure in the app sat a week stale behind a green
 * status. A support ticket was the monitoring.
 *
 * The fix is not another error handler. A platform kill raises nothing catchable
 * — no throw, no log, no finally — so the only evidence it ever leaves is a
 * success that did not arrive. Detecting that requires comparing the last
 * SUCCESS against the schedule, which is all this module does.
 *
 * Two properties make it hard to blind:
 *
 *  - **Absence ages into an alarm.** A job that has never succeeded is judged
 *    against `created_at`, so it goes overdue on schedule instead of being
 *    excused for lack of a baseline. (`Number(null) === 0` reading as "fresh"
 *    is the same bug that made the previous watchdog useless.)
 *  - **The registry is checked against the scheduler by a test.** The old
 *    dashboard was blind to two of five crons because its coverage was a
 *    hand-maintained list nobody revisited. Adding a cron without registering it
 *    now fails the build.
 */
import { getClient } from "@/db";

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */

export interface JobSpec {
  /** The job's key — the `/api/cron/*` route that also triggers it by hand. */
  path: string;
  /** Cron expression, exactly as the scheduler registers it. */
  schedule: string;
  /** Plain-English description for the health screen. */
  what: string;
  /** Scheduled interval in seconds, derived from `schedule`. */
  everySeconds: number;
  /**
   * How this job is referred to in a SENTENCE — "the nightly pipeline", not
   * "/api/cron". Lower-case and article-first so it drops into narrated copy
   * mid-clause; the health screen capitalises the first letter itself.
   *
   * `what` cannot do this job. It is a comma-separated inventory of steps
   * ("Woo sync + recompute, digests, automations, backups, …") written to be
   * read in a table cell, and pasting it into a verdict sentence produces
   * something nobody would say out loud.
   */
  label: string;
  /**
   * What stops being true when this job stops running — the blast radius.
   *
   * It lives in the registry rather than in the page because it is a fact about
   * the JOB, and because the alternative is what the health screen used to do:
   * one hardcoded sentence naming the nightly pipeline's consequences, printed
   * whichever job had actually broken. Each entry is a surface as the app names
   * it in the sidebar, so a reader can go and look at the thing being described.
   */
  affects: readonly string[];
}

const MIN = 60;
const HOUR = 3600;

/**
 * Every scheduled job, with the interval its cron expression implies.
 *
 * `everySeconds` is stated rather than parsed: a cron parser would be a
 * dependency and a source of its own bugs, and these five expressions change
 * about once a year. The test asserts the PATH and SCHEDULE match what
 * `src/lib/runtime/scheduler.ts` actually registers, so the pair can't silently
 * drift — only the derived interval is trusted to a human, and it is checked
 * for plausibility there too.
 *
 * It used to be checked against `vercel.json`, which is gone with the rest of
 * the Vercel coupling. Same guarantee, new source of truth: the thing that
 * really runs these jobs.
 */
export const JOBS: readonly JobSpec[] = [
  {
    path: "/api/cron",
    schedule: "0 2 * * *",
    what: "Woo sync + recompute, digests, automations, backups, Google sync, retention",
    everySeconds: 24 * HOUR,
    label: "the nightly pipeline",
    affects: ["Analytics", "AI Insights", "Store Pulse"],
  },
  {
    path: "/api/cron/campaigns",
    schedule: "*/5 * * * *",
    what: "Campaign sends, automation fast tick, catch-up recompute, watchdogs",
    everySeconds: 5 * MIN,
    label: "the campaign tick",
    affects: ["campaign sends", "automations", "the catch-up rebuild"],
  },
  {
    path: "/api/cron/imap-poll",
    schedule: "*/10 * * * *",
    what: "Pull unseen email from the shared and private mailboxes",
    everySeconds: 10 * MIN,
    label: "the mail poller",
    affects: ["Conversations"],
  },
  {
    path: "/api/cron/auto-tasks",
    schedule: "0 7 * * *",
    what: "Auto-generated follow-up tasks",
    everySeconds: 24 * HOUR,
    label: "the task generator",
    affects: ["today's follow-up tasks"],
  },
  {
    path: "/api/cron/backup",
    // Offset from the sync so a full dump and a full sync never contend.
    schedule: "30 3,9,15,21 * * *",
    what: "Drive backup: weekly full, 6-hourly incremental",
    everySeconds: 6 * HOUR,
    label: "the Drive backup",
    affects: ["Drive backups"],
  },
];

export function jobSpec(path: string): JobSpec | undefined {
  return JOBS.find((j) => j.path === path);
}

/**
 * Grace multiplier before a missing success counts as overdue.
 *
 * 1.5 means one whole missed run plus half an interval of slack — tight enough
 * that a broken 5-minute cron is flagged inside 8 minutes, loose enough that a
 * nightly job starting 40 minutes late is not an alarm. A multiplier below 1
 * would fire on a job that is merely mid-run.
 */
export const OVERDUE_FACTOR = 1.5;

/* ------------------------------------------------------------------ */
/* Recording                                                           */
/* ------------------------------------------------------------------ */

/**
 * Make sure a row exists for `path`, and keep its expected interval current.
 *
 * The row is what gives a never-successful job an age. Without one, "no
 * heartbeat" and "no such job" are the same absence, and the second silences
 * the first.
 */
async function ensureRow(spec: JobSpec): Promise<void> {
  await getClient().query(
    `INSERT INTO job_heartbeats (job, expected_every_seconds)
     VALUES ($1, $2)
     ON CONFLICT (job) DO UPDATE SET expected_every_seconds = EXCLUDED.expected_every_seconds`,
    [spec.path, spec.everySeconds],
  );
}

/** Ensure every registered job has a row. Cheap; called by the read paths so a
 * job that has genuinely never run still appears on the health screen as
 * "never", rather than not appearing at all. */
export async function ensureJobRows(): Promise<void> {
  for (const spec of JOBS) await ensureRow(spec);
}

async function beatStart(spec: JobSpec): Promise<void> {
  await ensureRow(spec);
  await getClient().query(`UPDATE job_heartbeats SET last_started_at = now() WHERE job = $1`, [spec.path]);
}

async function beatSuccess(spec: JobSpec, durationMs: number): Promise<void> {
  await getClient().query(
    `UPDATE job_heartbeats
        SET last_success_at = now(), last_duration_ms = $2,
            last_error = NULL, consecutive_failures = 0
      WHERE job = $1`,
    [spec.path, Math.round(durationMs)],
  );
}

async function beatFailure(spec: JobSpec, durationMs: number, message: string): Promise<void> {
  await getClient().query(
    `UPDATE job_heartbeats
        SET last_duration_ms = $2, last_error = $3,
            consecutive_failures = consecutive_failures + 1
      WHERE job = $1`,
    [spec.path, Math.round(durationMs), message.slice(0, 500)],
  );
}

/**
 * Run a job's work and record start, success and failure around it.
 *
 * `failure` exists because of how these cron routes are written: most of them
 * isolate every step in its own try/catch so one broken step cannot skip the
 * rest, which is right — and which means the handler returns normally even when
 * the thing it exists to do did not happen. `/api/cron` swallowing a pipeline
 * error and then recording a healthy heartbeat would rebuild exactly the blind
 * spot this module was written to remove. So a caller that knows its result can
 * be a failure says so, and the heartbeat believes the caller over the absence
 * of a throw.
 *
 * The heartbeat writes are individually best-effort: monitoring must never be
 * the reason a cron fails. A failure to RECORD is logged loudly, because a
 * silent monitoring failure is the whole disease.
 */
export async function withHeartbeat<T>(
  path: string,
  fn: () => Promise<T>,
  opts: { failure?: (result: T) => string | null | undefined } = {},
): Promise<T> {
  const spec = jobSpec(path);
  if (!spec) {
    // Unregistered means invisible to the health screen and to overdueJobs().
    // Run the work anyway — refusing would turn a monitoring gap into an outage
    // — but say so, and the registry test stops this reaching production.
    console.error(`[heartbeat] no registry entry for "${path}" — it will not be monitored`);
    return fn();
  }
  const startedAt = Date.now();
  try {
    await beatStart(spec);
  } catch (err) {
    console.error(`[heartbeat] could not record the start of ${path}:`, err);
  }
  try {
    const result = await fn();
    const declared = opts.failure?.(result);
    try {
      if (declared) await beatFailure(spec, Date.now() - startedAt, declared);
      else await beatSuccess(spec, Date.now() - startedAt);
    } catch (err) {
      console.error(`[heartbeat] could not record the outcome of ${path}:`, err);
    }
    return result;
  } catch (err) {
    try {
      await beatFailure(spec, Date.now() - startedAt, err instanceof Error ? err.message : String(err));
    } catch (e2) {
      console.error(`[heartbeat] could not record the failure of ${path}:`, e2);
    }
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

/** How a job is doing, in the four states worth distinguishing. */
export type JobStatus = "ok" | "late" | "failing" | "never";

export interface JobHealth extends JobSpec {
  lastStartedAt: string | null;
  lastSuccessAt: string | null;
  lastDurationMs: number | null;
  lastError: string | null;
  consecutiveFailures: number;
  /** Seconds since the last success — or since the row appeared, when it has
   * never succeeded. Never null: absence has an age. */
  staleSeconds: number;
  overdue: boolean;
  status: JobStatus;
}

interface HeartbeatRow {
  job: string;
  created_at: string | null;
  last_started_at: string | null;
  last_success_at: string | null;
  last_duration_ms: number | null;
  last_error: string | null;
  consecutive_failures: number;
  stale_seconds: number | null;
}

/**
 * Classify a job from its row.
 *
 * Split out from the query so the rules are testable without a database, and so
 * "what counts as broken" lives in one readable place rather than inside SQL.
 */
export function classify(
  spec: JobSpec,
  row: { lastSuccessAt: string | null; consecutiveFailures: number; staleSeconds: number },
): { overdue: boolean; status: JobStatus } {
  const overdue = row.staleSeconds > spec.everySeconds * OVERDUE_FACTOR;
  if (!row.lastSuccessAt) return { overdue, status: "never" };
  // Failing is reported even inside the grace window: a job that ran and threw
  // twice in a row is a fault now, not in another half-interval.
  if (row.consecutiveFailures > 0) return { overdue, status: "failing" };
  return { overdue, status: overdue ? "late" : "ok" };
}

/** Every registered job with its current health, in registry order. */
export async function jobHealth(): Promise<JobHealth[]> {
  await ensureJobRows();
  const { rows } = await getClient().query<HeartbeatRow>(
    `SELECT job, created_at::text, last_started_at::text, last_success_at::text,
            last_duration_ms, last_error, consecutive_failures,
            extract(epoch FROM now() - coalesce(last_success_at, created_at, now()))::int AS stale_seconds
       FROM job_heartbeats`,
  );
  const byPath = new Map(rows.map((r) => [r.job, r]));
  return JOBS.map((spec) => {
    const r = byPath.get(spec.path);
    const base = {
      lastSuccessAt: r?.last_success_at ?? null,
      consecutiveFailures: Number(r?.consecutive_failures ?? 0),
      staleSeconds: Math.max(0, Number(r?.stale_seconds ?? 0)),
    };
    return {
      ...spec,
      ...base,
      lastStartedAt: r?.last_started_at ?? null,
      lastDurationMs: r?.last_duration_ms ?? null,
      lastError: r?.last_error ?? null,
      ...classify(spec, base),
    };
  });
}

/** Only the jobs that should have run by now and haven't, or that are failing.
 * This is what the watchdog alerts on and what the digest reports. */
export async function overdueJobs(): Promise<JobHealth[]> {
  return (await jobHealth()).filter((j) => j.overdue || j.status === "failing");
}
