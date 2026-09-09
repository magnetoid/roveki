import * as cron from "node-cron";
import { runPipeline } from "../pipeline";

/** Cron expression for the auto-refresh pipeline. Default: every 6 hours. */
const CRON = process.env.SYNC_CRON ?? "0 */6 * * *";

declare global {
  var __rovekiSchedulerStarted: boolean | undefined;
}

/**
 * Start the in-process scheduler. PGlite is single-writer, so the scheduler
 * runs inside the Next.js server process (started from instrumentation.ts)
 * rather than as a separate worker.
 */
export function startScheduler(): void {
  if (globalThis.__rovekiSchedulerStarted) return;
  if (process.env.DISABLE_SCHEDULER === "1") {
    console.log("[scheduler] disabled via DISABLE_SCHEDULER");
    return;
  }
  if (!cron.validate(CRON)) {
    console.warn(`[scheduler] invalid SYNC_CRON "${CRON}" — scheduler not started`);
    return;
  }
  globalThis.__rovekiSchedulerStarted = true;

  cron.schedule(CRON, async () => {
    try {
      console.log("[scheduler] running pipeline…");
      const result = await runPipeline({ trigger: "scheduled" });
      console.log(
        `[scheduler] pipeline done — recompute ${result.recompute.status}, segments ${result.segments.segments}` +
          (result.skipped.length ? `, skipped: ${result.skipped.join("; ")}` : ""),
      );
    } catch (err) {
      console.error("[scheduler] pipeline failed:", err);
    }
  });

  console.log(`[scheduler] started (${CRON}) — steps skip themselves when unconfigured`);
}
