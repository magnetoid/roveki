import * as cron from "node-cron";
import { runPipeline } from "../pipeline";

/**
 * The in-process scheduler — every recurring job the app runs.
 *
 * PGlite is single-writer, so this lives inside the Next.js server process
 * (started from instrumentation.ts) rather than as a separate worker.
 *
 * ## Why it grew
 *
 * On Vercel these cadences lived in `vercel.json` and Vercel Cron called the
 * `/api/cron/*` routes on the platform's schedule. The app moved to Coolify,
 * where nothing calls those routes — and this scheduler ran the sync pipeline
 * ONLY. Digests, automations, campaign sends, backups and IMAP polling had
 * therefore not run at all since the move: no error, no alert, simply nothing
 * happening, which is the worst shape a scheduling failure can take.
 *
 * Each job below calls the same library function its route calls, rather than
 * making an HTTP request to itself — the route would need a base URL and the
 * cron secret to reach, and an in-process call cannot be blocked by the app's
 * own proxy. The `/api/cron/*` routes stay: they are how an external scheduler
 * or an operator triggers a job by hand, and they are what the health page
 * heartbeats are keyed on.
 *
 * ## Rules every job obeys
 *
 * - **Isolated.** One job throwing never stops another, and never crashes the
 *   server process it shares.
 * - **Non-overlapping.** A tick is skipped while the previous one is still
 *   running. Sync and backup both take minutes and both write; two at once
 *   would race rather than go faster.
 * - **Observable.** Each run reports through `withHeartbeat` under the same key
 *   its route used, so Super Admin → App health still sees the job and still
 *   goes red when it stops.
 * - **Graceful-off.** Every step already returns early when its dependency is
 *   unconfigured, so an app with no mailbox or no Drive simply does nothing.
 */

/** Sync cadence stays overridable — it is the one an operator tunes. */
const SYNC_CRON = process.env.SYNC_CRON ?? "0 */6 * * *";

declare global {
  var __rovekiSchedulerStarted: boolean | undefined;
}

export interface Job {
  /** Heartbeat key. The route path it mirrors, so health history is continuous. */
  key: string;
  name: string;
  cron: string;
  run: () => Promise<unknown>;
}

/** Jobs currently mid-run, so a slow one does not stack up behind itself. */
const running = new Set<string>();

/**
 * Every job, exported so the heartbeat registry can be checked against what is
 * actually scheduled. `no-unregistered-job.test.ts` asserts the two agree —
 * the guarantee the old vercel.json comparison used to give.
 */
export function buildJobs(): Job[] {
  return [
    {
      key: "scheduler/sync",
      name: "sync + recompute",
      cron: SYNC_CRON,
      run: async () => {
        const r = await runPipeline({ trigger: "scheduled" });
        return `recompute ${r.recompute.status}, segments ${r.segments.segments}${r.skipped.length ? `, skipped: ${r.skipped.join("; ")}` : ""}`;
      },
    },
    {
      // Campaign sends and EVENT-triggered enrolments, so a landing-page lead
      // or a tag change starts a flow within a tick instead of waiting a day.
      key: "/api/cron/campaigns",
      name: "campaign sends + event enrolments",
      cron: "*/5 * * * *",
      run: async () => {
        const [{ runDueCampaigns }, { runDueAutomations }, { isPluginEnabled }] = await Promise.all([
          import("@/lib/campaigns/engine"),
          import("@/lib/automation/engine"),
          import("@/lib/plugins"),
        ]);
        const parts: string[] = [];
        if (await isPluginEnabled("campaigns")) {
          const c = await runDueCampaigns({ budgetMs: 120_000 });
          parts.push(`campaigns ${c.sent} sent`);
        }
        if (await isPluginEnabled("automation")) {
          const a = await runDueAutomations({ enroll: "events", budgetMs: 60_000 });
          parts.push(`automations ${a.advanced} advanced`);
        }
        return parts.join(", ") || "nothing due";
      },
    },
    {
      key: "/api/cron/imap-poll",
      name: "inbound mail",
      cron: "*/10 * * * *",
      run: async () => {
        const { pollAllMailboxes } = await import("@/lib/messaging/imap");
        const r = await pollAllMailboxes({ max: 80, budgetMs: 110_000 });
        return `${r.stored} stored of ${r.fetched} fetched across ${r.mailboxes} mailbox(es)`;
      },
    },
    {
      // The nightly pass: digests, the FULL automation enrolment (segment
      // matching-key scans, too heavy for the 5-minute tick) and the Omnisend
      // campaign mirror.
      key: "/api/cron",
      name: "nightly digests + full enrolment",
      cron: "0 2 * * *",
      run: async () => {
        const [{ runDueDigests }, { runDueAutomations }, { syncCampaigns }, { isPluginEnabled }, { isOmnisendConfigured }] =
          await Promise.all([
            import("@/lib/messaging/notifications"),
            import("@/lib/automation/engine"),
            import("@/lib/omnisend/campaigns"),
            import("@/lib/plugins"),
            import("@/lib/settings"),
          ]);
        const parts: string[] = [];
        const d = await runDueDigests();
        parts.push(`digests ${d.sent} sent`);
        if (await isPluginEnabled("automation")) {
          const a = await runDueAutomations({ enroll: "all", budgetMs: 120_000 });
          parts.push(`automations ${a.enrolled} enrolled, ${a.advanced} advanced`);
        }
        if (await isOmnisendConfigured()) {
          const o = await syncCampaigns({ budgetMs: 60_000 });
          parts.push(`omnisend ${o.upserted} campaigns`);
        }
        return parts.join(", ");
      },
    },
    {
      key: "/api/cron/auto-tasks",
      name: "auto-tasks",
      cron: "0 7 * * *",
      run: async () => {
        const { runAutoTasks } = await import("@/lib/crm/auto-tasks");
        const r = await runAutoTasks();
        return `${r.created} created, ${r.retired} retired`;
      },
    },
    {
      // Roveki wakes Janus, its inside brain, for the day's routines. After the
      // 07:00 auto-tasks would be too late for a morning worklist and before the
      // overnight sync too early for fresh figures, so it sits between them.
      // Graceful-off: does nothing unless an admin has connected Janus AND
      // switched routines on.
      key: "scheduler/janus-routines",
      name: "Janus routines",
      cron: "30 6 * * *",
      run: async () => {
        const [{ runScheduledRoutines }, { purgeOldJanusRecords }] = await Promise.all([
          import("@/lib/janus/client"),
          import("@/lib/janus/retention"),
        ]);
        // Housekeeping runs whether or not routines are switched on: the log
        // also fills from "Run now" and from anything approved by hand.
        const purged = await purgeOldJanusRecords().catch((e) => {
          console.error("[scheduler] Janus retention failed:", e);
          return null;
        });
        const ran = await runScheduledRoutines();
        return purged ? `${ran}; purged ${purged.activity} activity, ${purged.proposals} proposals, ${purged.runs} runs` : ran;
      },
    },
    {
      // Offset an hour from the sync so a full dump and a full sync do not
      // contend for the same database at the same minute.
      key: "/api/cron/backup",
      name: "backup",
      cron: "30 3,9,15,21 * * *",
      run: async () => {
        const [{ runDueBackup }, { runBlobBackupIfDue }] = await Promise.all([
          import("@/lib/backup/core"),
          import("@/lib/backup/blob"),
        ]);
        const r = await runDueBackup({ budgetMs: 600_000 });
        // Document FILES are not in the DB archive — copied to Drive ~weekly.
        // Best-effort and isolated: a slow file copy must never fail a DB
        // backup that already succeeded.
        const files = await runBlobBackupIfDue().catch((e) => {
          console.error("[scheduler] file backup failed:", e);
          return null;
        });
        if (!r) return "not due (no Drive backup configured)";
        return `db ${r.filename} (${r.sizeBytes} bytes)${files ? `, files ${files.status}` : ""}`;
      },
    },
  ];
}

export function startScheduler(): void {
  if (globalThis.__rovekiSchedulerStarted) return;
  if (process.env.DISABLE_SCHEDULER === "1") {
    console.log("[scheduler] disabled via DISABLE_SCHEDULER");
    return;
  }
  globalThis.__rovekiSchedulerStarted = true;

  const jobs = buildJobs();
  const started: string[] = [];
  for (const job of jobs) {
    if (!cron.validate(job.cron)) {
      console.warn(`[scheduler] invalid cron "${job.cron}" for ${job.name} — not scheduled`);
      continue;
    }
    cron.schedule(job.cron, async () => {
      if (running.has(job.key)) {
        console.log(`[scheduler] ${job.name}: previous run still going, skipping this tick`);
        return;
      }
      running.add(job.key);
      try {
        const { withHeartbeat } = await import("@/lib/observability/heartbeat");
        const summary = await withHeartbeat(job.key, job.run);
        console.log(`[scheduler] ${job.name}: ${String(summary ?? "done")}`);
      } catch (err) {
        console.error(`[scheduler] ${job.name} failed:`, err);
      } finally {
        running.delete(job.key);
      }
    });
    started.push(`${job.name} (${job.cron})`);
  }

  console.log(`[scheduler] started — ${started.join(" · ")}`);
}
