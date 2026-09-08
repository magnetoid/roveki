/** Read-only Omnisend pull orchestrator. Mirrors woo/sync.ts: an in-memory
 *  guard against concurrent runs plus a durable `sync_runs` row (type "omnisend")
 *  so the UI can show live progress and last-pull status. All three steps are
 *  GET reads / local reads — the Omnisend write switch is never touched, and each
 *  step is isolated so one failure can't sink the others. */
import { and, eq, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { syncRuns } from "@/db/schema";
import { enrichFromOmnisend, gapFillFromOmnisend } from "./enrich";
import { importOmnisendSubscribers } from "./subscribers";
import { syncCampaigns } from "./campaigns";
import { tryAcquireLock, releaseLock } from "@/lib/db-lock";

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err));

export interface OmnisendPullResult {
  subscribers: { scanned: number; created: number } | null;
  contacts: { scanned: number; matched: number } | null;
  gapFill: { phone: number; location: number } | null;
  campaigns: { scanned: number; upserted: number } | null;
  errors: string[];
}

let running = false;

/** True while a pull is in progress in THIS instance (concurrency guard). Note:
 *  serverless instances don't share this — the UI detects "running" from the
 *  sync_runs row status, not this flag. */
/** Cross-instance mutex key for the pull (see runOmnisendPull). */
const OMNISEND_PULL_LOCK = "omnisend_pull";

export function isOmnisendPullRunning(): boolean {
  return running;
}

export async function runOmnisendPull(
  opts: { trigger?: "manual" | "scheduled" } = {},
): Promise<OmnisendPullResult> {
  if (running) throw new Error("An Omnisend pull is already running");
  // `running` is module state, so it only knows about THIS serverless instance —
  // two admins clicking at once landed on different instances and both pulls ran,
  // doubling the Omnisend API load and interleaving their upserts. The DB lock is
  // the cross-instance half of the same guard.
  const token = await tryAcquireLock(OMNISEND_PULL_LOCK, 900);
  if (!token) throw new Error("An Omnisend pull is already running");
  running = true;

  try {
    const db = await getDb();
    // Self-heal: a prior run stuck "running" (instance death, or the error-path
    // status update itself failing — the one swallowed .catch below) would show
    // as running forever and make the UI spinner eternal. A whole pull runs in
    // one invocation, so anything older than 15 minutes is definitionally dead.
    await db
      .update(syncRuns)
      .set({ status: "error", finishedAt: new Date(), error: "stale — marked failed by the next pull" })
      .where(
        and(
          eq(syncRuns.type, "omnisend"),
          eq(syncRuns.status, "running"),
          lt(syncRuns.startedAt, new Date(Date.now() - 15 * 60_000)),
        ),
      );
    const [run] = await db
      .insert(syncRuns)
      .values({ type: "omnisend", status: "running", trigger: opts.trigger ?? "manual" })
      .returning();
    const started = Date.now();
    const result: OmnisendPullResult = {
      subscribers: null,
      contacts: null,
      gapFill: null,
      campaigns: null,
      errors: [],
    };

    try {
      // Import subscribers (non-buyers) FIRST so the enrichment pass below picks
      // them up in the same run.
      try {
        result.subscribers = await importOmnisendSubscribers();
      } catch (err) {
        result.errors.push(`subscribers: ${msg(err)}`);
      }
      try {
        result.contacts = await enrichFromOmnisend();
      } catch (err) {
        result.errors.push(`contacts: ${msg(err)}`);
      }
      try {
        result.gapFill = await gapFillFromOmnisend();
      } catch (err) {
        result.errors.push(`gap-fill: ${msg(err)}`);
      }
      try {
        result.campaigns = await syncCampaigns();
      } catch (err) {
        result.errors.push(`campaigns: ${msg(err)}`);
      }

      const ranSomething = Boolean(
        result.subscribers || result.contacts || result.gapFill || result.campaigns,
      );
      const status = result.errors.length === 0 ? "success" : ranSomething ? "partial" : "error";
      await db
        .update(syncRuns)
        .set({
          status,
          finishedAt: new Date(),
          durationMs: Date.now() - started,
          stats: result,
          error: result.errors.join("; ") || null,
        })
        .where(eq(syncRuns.id, run.id));
      return result;
    } catch (err) {
      // Catastrophic (e.g. the status update itself failed) — best-effort mark errored.
      await db
        .update(syncRuns)
        .set({ status: "error", finishedAt: new Date(), durationMs: Date.now() - started, error: msg(err) })
        .where(eq(syncRuns.id, run.id))
        .catch(() => {});
      throw err;
    }
  } finally {
    running = false;
    await releaseLock(OMNISEND_PULL_LOCK, token);
  }
}
