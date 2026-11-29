/**
 * Roveki → Janus: waking it up.
 *
 * Janus runs beside Roveki as its own service. Roveki starts a run on Janus's
 * API with a routine's instructions; Janus then works through its door
 * (/api/janus/mcp) and what it does appears in the activity log.
 *
 * Janus does not call back when a run ends, so a row in `agent_runs` records one
 * true thing: whether Janus accepted the run. "started" means accepted, nothing
 * more. A run Janus refused, or that never reached it, is recorded as failed —
 * with a reason a person can act on and never with Janus's response body, which
 * can echo a key.
 */
import { getDb } from "@/db";
import { agentRuns } from "@/db/schema";
import { getJanusConnection, getJanusSettings } from "./settings";
import { ROUTINES, findRoutine } from "./routines";

export type Trigger = "schedule" | "manual";
export type StartResult = { ok: true; janusRunId: string | null } | { ok: false; error: string };

interface StartOptions {
  trigger: Trigger;
  triggeredBy?: number;
  /** Replaced in tests. */
  fetchImpl?: typeof fetch;
}

/** Long enough for Janus to accept a run; it answers at once and works after. */
const START_TIMEOUT_MS = 15_000;

async function record(routine: string, o: StartOptions, status: "started" | "failed", fields: { janusRunId?: string | null; error?: string }) {
  const db = await getDb();
  await db.insert(agentRuns).values({
    routine,
    trigger: o.trigger,
    triggeredBy: o.triggeredBy ?? null,
    status,
    janusRunId: fields.janusRunId ?? null,
    error: fields.error?.slice(0, 500) ?? null,
  });
}

export async function startRoutine(routineId: string, o: StartOptions): Promise<StartResult> {
  const routine = findRoutine(routineId);
  if (!routine) return { ok: false, error: "There is no routine with that name." };
  const conn = await getJanusConnection();
  // Not connected is a setup state, not a failed run: nothing is recorded.
  if (!conn) return { ok: false, error: "Janus is not connected yet. Add its address and API key in Super Admin → Janus." };

  const fail = async (error: string): Promise<StartResult> => {
    await record(routine.id, o, "failed", { error });
    return { ok: false, error };
  };

  let res: Response;
  try {
    res = await (o.fetchImpl ?? fetch)(`${conn.url}/v1/runs`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${conn.apiKey}` },
      body: JSON.stringify({
        input: routine.instructions,
        // One session per routine per day, so a second run the same day
        // continues from the first instead of starting blind.
        session_id: `roveki-${routine.id}-${new Date().toISOString().slice(0, 10)}`,
      }),
      signal: AbortSignal.timeout(START_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    return fail(timedOut ? "Janus did not answer in time." : "Janus could not be reached. Check that it is running and that its address is right.");
  }
  if (!res.ok) {
    return fail(
      res.status === 401 || res.status === 403
        ? `Janus refused the API key (${res.status}). Check the key in Super Admin → Janus.`
        : res.status === 429
          ? "Janus is busy with other runs (429). Try again shortly."
          : `Janus answered with an error (${res.status}).`,
    );
  }
  const body = (await res.json().catch(() => null)) as { run_id?: unknown } | null;
  const janusRunId = typeof body?.run_id === "string" ? body.run_id : null;
  await record(routine.id, o, "started", { janusRunId });
  return { ok: true, janusRunId };
}

/** The scheduler's entry point: run every routine, if routines are switched on.
 * Returns a sentence for the scheduler's heartbeat. */
export async function runScheduledRoutines(o: { fetchImpl?: typeof fetch } = {}): Promise<string> {
  const s = await getJanusSettings();
  if (!s.routinesEnabled) return "routines are switched off";
  if (!s.url || !s.apiKeySet) return "Janus is not connected";
  let started = 0;
  const failed: string[] = [];
  for (const routine of ROUTINES) {
    const r = await startRoutine(routine.id, { trigger: "schedule", fetchImpl: o.fetchImpl });
    if (r.ok) started++;
    else failed.push(`${routine.id}: ${r.error}`);
  }
  return `${started} started${failed.length ? `, ${failed.length} failed (${failed.join("; ")})` : ""}`;
}

export type RunRow = typeof agentRuns.$inferSelect;

export async function listRuns(limit = 20): Promise<RunRow[]> {
  const db = await getDb();
  const { desc } = await import("drizzle-orm");
  return db.select().from(agentRuns).orderBy(desc(agentRuns.id)).limit(Math.min(Math.max(limit, 1), 100));
}
