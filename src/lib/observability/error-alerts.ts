import { AsyncLocalStorage } from "node:async_hooks";
import { getClient } from "@/db";
import { notify } from "@/lib/messaging/notify";

/**
 * Error alerting — the "alert" stage of capture → normalize → fingerprint →
 * store → alert. Admins get a bell + web-push the moment a NEW error
 * fingerprint appears (repeats only fold into the existing row and stay
 * quiet), and an hourly cron check flags error-rate spikes.
 *
 * Two safety properties matter more than the alerts themselves:
 *  - Reentrancy: a failing notify() logs via console.error, which the capture
 *    routes back into logError → maybeAlertNewError. The guard breaks that loop.
 *    It is scoped to the alert's OWN async work rather than being a module-wide
 *    flag: a global one meant that whenever any alert was in flight (a web-push
 *    fan-out takes seconds) every concurrent alert was dropped — including a
 *    fatal, which is precisely the one that must never be lost, and which could
 *    then never alert later because its fingerprint count had moved past 1.
 *  - Throttling: an error storm mints many new fingerprints; at most one
 *    new-error alert per 10 minutes (fatal bypasses the throttle — a crash
 *    should never be silenced by a preceding trickle of minor errors).
 */

const NEW_ERROR_THROTTLE_MIN = 10;
const SPIKE_MIN_ACTIVE = 6; // fewer distinct errors than this is never a spike
const SPIKE_FACTOR = 3; // ...and it must be ≥ 3× the previous hour

const alerting = new AsyncLocalStorage<boolean>();

async function activeAdminIds(): Promise<number[]> {
  const { rows } = await getClient().query<{ id: number }>(
    `SELECT id FROM users WHERE active = true AND role = 'admin'`,
  );
  return rows.map((r) => Number(r.id));
}

/** True if an alert of one of these types went out within the last `minutes`. */
async function recentlyAlerted(types: string[], minutes: number): Promise<boolean> {
  const { rows } = await getClient().query<{ "?column?": number }>(
    `SELECT 1 FROM notifications
      WHERE type = ANY($1) AND created_at > now() - make_interval(mins => $2::int)
      LIMIT 1`,
    [types, minutes],
  );
  return rows.length > 0;
}

/**
 * Alert admins about a just-captured error, called by logError after the
 * write. Only a NEW fingerprint (count === 1) alerts — folds are silent.
 * Best-effort: every failure is swallowed (alerting must never fail logging).
 */
export async function maybeAlertNewError(row: {
  count: number;
  level: string;
  message: string;
  source: string;
}): Promise<void> {
  if (alerting.getStore()) return; // notify() failure → console.error → capture → here: break the loop
  if (row.count !== 1) return;
  await alerting.run(true, async () => {
    try {
      const fatal = row.level === "fatal";
      if (!fatal && (await recentlyAlerted(["error_new", "error_fatal"], NEW_ERROR_THROTTLE_MIN))) return;

      const admins = await activeAdminIds();
      if (admins.length === 0) return;
      await notify(admins, {
        type: fatal ? "error_fatal" : "error_new",
        title: fatal ? "Fatal error captured" : "New error captured",
        body: `[${row.source}] ${row.message}`.slice(0, 140),
        href: "/admin/errors",
      });
    } catch {
      /* alerting is best-effort by definition */
    }
  });
}

/**
 * Spike check (runs on the frequent cron): compares how many fingerprints were
 * seen for the FIRST time in the last hour against the hour before.
 *
 * It must key on `first_seen_at`, not `last_seen_at`. The error log folds
 * repeats into one row, so a chronic background failure — a per-user calendar
 * sync that fails every few minutes, say — keeps its `last_seen_at` inside the
 * current hour forever: it counts as "current" on every run and can never appear
 * in the previous-hour bucket. Half a dozen such errors made `prev` permanently
 * 0 and fired a spike alert on every single check, while a real burst of new
 * failures was indistinguishable from that noise. `first_seen_at` is immutable,
 * so this measures what the alert claims to: newly-broken things per hour.
 */
export async function checkErrorSpike(): Promise<{ spiked: boolean; active: number }> {
  try {
    const { rows } = await getClient().query<{ cur: number; prev: number }>(
      `SELECT
         count(*) FILTER (WHERE first_seen_at > now() - interval '1 hour')::int AS cur,
         count(*) FILTER (WHERE first_seen_at <= now() - interval '1 hour'
                            AND first_seen_at > now() - interval '2 hours')::int AS prev
       FROM error_logs`,
    );
    const cur = Number(rows[0]?.cur ?? 0);
    const prev = Number(rows[0]?.prev ?? 0);
    const spiked = cur >= Math.max(SPIKE_MIN_ACTIVE, SPIKE_FACTOR * prev);
    if (!spiked) return { spiked: false, active: cur };
    if (await recentlyAlerted(["error_spike"], 60)) return { spiked: true, active: cur };

    const admins = await activeAdminIds();
    if (admins.length > 0) {
      await notify(admins, {
        type: "error_spike",
        title: "Error spike detected",
        body: `${cur} new errors appeared in the last hour (previous hour: ${prev}).`,
        href: "/admin/errors",
      });
    }
    return { spiked: true, active: cur };
  } catch {
    return { spiked: false, active: 0 };
  }
}

/**
 * Tell admins when a scheduled job has not succeeded on schedule.
 *
 * This is the general form of the seven-day outage. The specific watchdog below
 * asks "are the customer figures fresh"; this one asks the question that covers
 * every job we run, including the three that had no liveness signal at all and
 * the two whose signal reported that a run had STARTED. A platform kill leaves
 * no error to alert on, so the only detectable evidence is a success that did
 * not arrive by the time the schedule says it should have.
 *
 * Throttled to one alert per six hours. A job that is down stays down, and an
 * alarm that repeats every five minutes is an alarm people filter out — which
 * would put us back where we started, with the alert technically firing and
 * nobody reading it.
 */
export async function checkOverdueJobs(): Promise<{ overdue: string[] }> {
  try {
    const { overdueJobs } = await import("./heartbeat");
    const late = await overdueJobs();
    if (late.length === 0) return { overdue: [] };
    if (await recentlyAlerted(["job_overdue"], 6 * 60)) return { overdue: late.map((j) => j.path) };

    const admins = await activeAdminIds();
    if (admins.length > 0) {
      const describe = (j: (typeof late)[number]) => {
        const hours = Math.round(j.staleSeconds / 3600);
        const ago = hours >= 2 ? `${hours}h` : `${Math.round(j.staleSeconds / 60)}m`;
        if (j.status === "never") return `${j.path} has never completed (${ago})`;
        if (j.status === "failing") return `${j.path} failed ${j.consecutiveFailures}× in a row`;
        return `${j.path} last succeeded ${ago} ago`;
      };
      await notify(admins, {
        type: "job_overdue",
        title: late.length === 1 ? "A scheduled job has stopped" : `${late.length} scheduled jobs have stopped`,
        body: late.map(describe).join("; ").slice(0, 200),
        href: "/admin/health",
      });
    }
    return { overdue: late.map((j) => j.path) };
  } catch (err) {
    console.error("[alerts] overdue-job check failed:", err);
    return { overdue: [] };
  }
}

/** Derived data older than this means the pipeline is not keeping up. Generous:
 * the catch-up recompute runs every 5 minutes, so half an hour behind is not a
 * slow tick — it is something stuck. */
const STALE_DERIVED_MS = 30 * 60_000;

/**
 * Tell someone when the data pipeline has stopped keeping up.
 *
 * Until now a wedged pipeline was invisible: sync would stop, or recomputes
 * would keep being skipped, and the only signal was a human eventually noticing
 * that a number looked wrong. Nothing checked whether the thing that produces
 * every figure in the app had actually run.
 *
 * Two independent symptoms, because they fail differently: derived data that is
 * outstanding and ageing (recompute not landing), and a backlog of order pushes
 * that have exhausted their retries (the store isn't answering, or those ids
 * cannot be pulled). Best-effort and self-throttled — a watchdog that fails, or
 * repeats every 5 minutes, teaches everyone to ignore it.
 *
 * Its own failure is LOGGED rather than swallowed. This function used to
 * discard its own exception entirely, which is the thing it exists to prevent
 * applied to itself: a watchdog that goes quiet when it breaks. It still must
 * not throw, because it runs inside a cron whose remaining steps have to
 * continue.
 */
export async function checkDataFreshness(): Promise<{
  stale: boolean;
  behindMs: number;
  /** ms since customer_metrics was last rebuilt; Infinity when never. */
  sinceRebuildMs: number;
  deadLettered: number;
}> {
  try {
    const { getRecomputeState, pendingAgeMs, derivedDataAgeMs, MAX_RECOMPUTE_GAP_MS } = await import(
      "@/lib/analytics/recompute-queue"
    );
    // TWO signals, because one of them was silently useless for seven days.
    //
    //  - behindMs answers "is queued work not being done" — tight (30 min) but
    //    blind when nothing is queued, which is exactly the state during the
    //    outage: pendingSince was null, this read 0, and the alarm never rang.
    //  - sinceRebuildMs answers "when were the figures last actually rebuilt",
    //    read from the rows themselves. It cannot be fooled by an absent marker.
    const behindMs = pendingAgeMs(await getRecomputeState());
    const sinceRebuildMs = await derivedDataAgeMs();

    const { rows } = await getClient().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM woo_push_backlog WHERE attempts >= $1`,
      [10],
    );
    const deadLettered = Number(rows[0]?.n ?? 0);
    const overdue = sinceRebuildMs > MAX_RECOMPUTE_GAP_MS;
    const stale = behindMs > STALE_DERIVED_MS || overdue || deadLettered > 0;
    if (!stale) return { stale: false, behindMs, sinceRebuildMs, deadLettered };
    if (await recentlyAlerted(["data_stale"], 120)) return { stale: true, behindMs, sinceRebuildMs, deadLettered };

    const admins = await activeAdminIds();
    if (admins.length > 0) {
      const parts: string[] = [];
      // Named in hours, not minutes: this alarm exists for the multi-day case,
      // and "1,832 minutes behind" is a number nobody converts under pressure.
      if (overdue) {
        parts.push(
          Number.isFinite(sinceRebuildMs)
            ? `customer figures haven't been rebuilt for ${Math.round(sinceRebuildMs / 3_600_000)} hours`
            : "customer figures have never been rebuilt, or the table is empty",
        );
      }
      if (behindMs > STALE_DERIVED_MS) parts.push(`metrics and segments are ${Math.round(behindMs / 60_000)} minutes behind`);
      if (deadLettered > 0) parts.push(`${deadLettered} order update(s) can't be pulled from the store`);
      await notify(admins, {
        type: "data_stale",
        title: "Data pipeline is behind",
        body: `${parts.join("; ")}. Customer figures and segments may be out of date.`,
        href: "/admin/server",
      });
    }
    return { stale: true, behindMs, sinceRebuildMs, deadLettered };
  } catch (err) {
    console.error("[alerts] data-freshness check failed:", err);
    return { stale: false, behindMs: 0, sinceRebuildMs: 0, deadLettered: 0 };
  }
}
