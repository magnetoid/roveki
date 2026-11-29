/** The record of everything Janus does — see the table's note in db/schema/agent.ts. */
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { agentActivity } from "@/db/schema";
import type { Risk, Subject } from "./tools/types";

export type Outcome = "ok" | "error" | "proposed" | "refused";

const MAX_STRING = 240;
const MAX_ITEMS = 20;

/** Arguments, cut down for storage. The log is for seeing what was asked — it
 * must not become a second copy of every message body and customer list Janus
 * ever handled. Strings are clipped, long lists are shortened, depth is capped. */
export function clip(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}… (${value.length} characters)` : value;
  if (value === null || typeof value !== "object") return value;
  if (depth >= 4) return "…";
  if (Array.isArray(value)) {
    const head = value.slice(0, MAX_ITEMS).map((v) => clip(v, depth + 1));
    return value.length > MAX_ITEMS ? [...head, `… and ${value.length - MAX_ITEMS} more`] : head;
  }
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, clip(v, depth + 1)]));
}

export interface ActivityInput {
  tool: string;
  risk: Risk;
  outcome: Outcome;
  summary: string;
  args?: unknown;
  subject?: Subject;
  proposalId?: number | null;
  durationMs?: number;
  error?: string | null;
}

/** Never throws: a failed log write must not turn a successful action into a
 * failed tool call that Janus then retries. */
export async function recordActivity(a: ActivityInput): Promise<void> {
  try {
    const db = await getDb();
    await db.insert(agentActivity).values({
      tool: a.tool,
      risk: a.risk,
      outcome: a.outcome,
      summary: a.summary.slice(0, 500),
      args: (clip(a.args ?? {}) ?? {}) as Record<string, unknown>,
      entity: a.subject?.entity ?? null,
      entityId: a.subject?.entityId ?? null,
      customerKey: a.subject?.customerKey ?? null,
      proposalId: a.proposalId ?? null,
      durationMs: a.durationMs ?? null,
      error: a.error ? a.error.slice(0, 1000) : null,
    });
  } catch (err) {
    console.error("[janus] could not record activity:", err);
  }
}

export type ActivityRow = typeof agentActivity.$inferSelect;

export async function listActivity(limit = 50): Promise<ActivityRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(agentActivity)
    .orderBy(desc(agentActivity.id))
    .limit(Math.min(Math.max(limit, 1), 200));
}
