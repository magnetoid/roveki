/**
 * AI over conversations — turn a finished call transcript into working
 * material: a short summary, sentiment, extracted action items (one click →
 * task) and a drafted follow-up message. Runs automatically when a
 * transcript completes and can be re-run on demand. Follows the app's AI
 * philosophy: the model proposes, a human approves — nothing is sent and no
 * task is created without a click.
 */
import { eq } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { calls, customerMetrics, type CallRow } from "@/db/schema";
import { aiComplete, aiConfigured } from "@/lib/crm/ai-summary";
import type { CallActionItem, CallFollowUp, CallSentiment } from "@/lib/calls/call-insight-types";

const SYSTEM = `You analyze sales/service phone-call transcripts for a UK skincare distributor's CRM.
The transcript has "Operator:" (our staff) and "Client:" (the customer) lines.
Reply with ONLY a JSON object — no prose, no markdown fences — shaped exactly:
{
  "summary": "2-3 sentences: what the call was about and how it ended",
  "sentiment": "positive" | "neutral" | "negative",
  "actionItems": [{ "title": "imperative, ≤80 chars", "priority": "low"|"normal"|"high", "dueInDays": 1-30 }],
  "followUp": { "subject": "email subject", "body": "short plain-text follow-up email from the operator, ready to send" } | null
}
Rules: actionItems only for real commitments or clear next steps (0-5 items, never invent);
followUp null when no follow-up makes sense; write the follow-up in the operator's voice,
warm and concise, no placeholders like [name] — use the client's actual name when known.`;

const MAX_TRANSCRIPT_CHARS = 9000;

interface ParsedInsights {
  summary: string;
  sentiment: CallSentiment;
  actionItems: CallActionItem[];
  followUp: CallFollowUp | null;
}

/** Defensive parse — models occasionally wrap JSON in prose or fences. */
export function parseInsights(text: string): ParsedInsights | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const raw = JSON.parse(match[0]) as Record<string, unknown>;
    const summary = typeof raw.summary === "string" ? raw.summary.trim() : "";
    if (!summary) return null;
    const sentiment: CallSentiment =
      raw.sentiment === "positive" || raw.sentiment === "negative" ? raw.sentiment : "neutral";
    const items = Array.isArray(raw.actionItems) ? raw.actionItems : [];
    const actionItems: CallActionItem[] = items
      .filter((i): i is Record<string, unknown> => Boolean(i) && typeof i === "object")
      .map((i): CallActionItem => ({
        title: String(i.title ?? "").trim().slice(0, 120),
        priority: i.priority === "low" || i.priority === "high" ? i.priority : "normal",
        dueInDays: Math.min(Math.max(Math.round(Number(i.dueInDays)) || 3, 1), 30),
      }))
      .filter((i) => i.title)
      .slice(0, 5);
    let followUp: CallFollowUp | null = null;
    const f = raw.followUp as Record<string, unknown> | null | undefined;
    if (f && typeof f === "object" && typeof f.subject === "string" && typeof f.body === "string" && f.body.trim()) {
      followUp = { subject: f.subject.trim().slice(0, 200), body: f.body.trim().slice(0, 4000) };
    }
    return { summary: summary.slice(0, 1500), sentiment, actionItems, followUp };
  } catch {
    return null;
  }
}

async function customerName(customerKey: string | null): Promise<string | null> {
  if (!customerKey) return null;
  const db = await getDb();
  const [row] = await db
    .select({ firstName: customerMetrics.firstName, lastName: customerMetrics.lastName })
    .from(customerMetrics)
    .where(eq(customerMetrics.customerKey, customerKey))
    .limit(1);
  return [row?.firstName, row?.lastName].filter(Boolean).join(" ") || null;
}

/**
 * Analyze one call's transcript and persist the insights. Safe to re-run
 * (overwrites). Returns the updated row, or the untouched row when there is
 * nothing to analyze / no AI configured.
 */
export async function analyzeCall(callId: number): Promise<CallRow | null> {
  const db = await getDb();
  const [call] = await db.select().from(calls).where(eq(calls.id, callId)).limit(1);
  if (!call) return null;
  if (!call.transcript || call.transcriptStatus !== "done") return call;

  if (!(await aiConfigured())) {
    const [row] = await db
      .update(calls)
      .set({ aiStatus: "unconfigured", updatedAt: new Date() })
      .where(eq(calls.id, callId))
      .returning();
    return row;
  }

  await db.update(calls).set({ aiStatus: "pending", updatedAt: new Date() }).where(eq(calls.id, callId));
  try {
    const name = await customerName(call.customerKey);
    const meta = [
      name ? `Client name: ${name}` : null,
      call.durationSec ? `Call length: ${Math.round(call.durationSec / 60)} min` : null,
      call.createdAt ? `Call date: ${call.createdAt.toISOString().slice(0, 10)}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    const transcript =
      call.transcript.length > MAX_TRANSCRIPT_CHARS
        ? call.transcript.slice(0, MAX_TRANSCRIPT_CHARS) + "\n[transcript truncated]"
        : call.transcript;

    // Summary + up to 5 items + a full follow-up draft need more room than the
    // default 500-token cap — a truncated reply is unparseable JSON.
    const { text, model } = await aiComplete(`${meta}\n\nTranscript:\n${transcript}`, SYSTEM, { maxTokens: 1500 });
    const parsed = parseInsights(text);
    if (!parsed) throw new Error(`Model returned no parseable insights: ${text.slice(0, 300)}`);

    const [row] = await db
      .update(calls)
      .set({
        aiStatus: "done",
        aiSummary: parsed.summary,
        aiSentiment: parsed.sentiment,
        aiActionItems: parsed.actionItems,
        aiFollowUp: parsed.followUp,
        aiModel: model,
        aiAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(calls.id, callId))
      .returning();
    return row;
  } catch (e) {
    console.error("[call-insights] analyze failed:", e);
    const [row] = await db
      .update(calls)
      .set({ aiStatus: "failed", updatedAt: new Date() })
      .where(eq(calls.id, callId))
      .returning();
    return row;
  }
}

/** Mark a created task on an action item so the UI shows it as done. Returns the
 * item's EFFECTIVE taskId: the one just set, or a pre-existing one if a
 * concurrent request already linked a task (so the caller can drop its
 * duplicate). Returns null when the call/item is gone. */
export async function markActionItemTask(callId: number, index: number, taskId: number): Promise<number | null> {
  const c = getClient();
  // ATOMIC claim: set items[index].taskId only if it is STILL null, in one statement.
  // The previous SELECT → mutate → write-the-whole-array version broke the very
  // contract this function documents: two concurrent requests both observed
  // taskId=null, both wrote, and each returned its OWN id — so the caller's
  // "effective !== created.id" dedupe never fired and TWO tasks were created (one
  // orphaned). Writing the whole array also erased a link a concurrent request had
  // just made at a DIFFERENT index. Under READ COMMITTED the loser re-evaluates this
  // WHERE against the winner's row, matches zero rows, and falls through to read the
  // winner's id back — which is exactly the "pre-existing one" the docstring promises.
  const { rows } = await c.query<{ taskId: number }>(
    `UPDATE calls
        SET ai_action_items = jsonb_set(ai_action_items, ARRAY[$2::text, 'taskId'], to_jsonb($3::int), true),
            updated_at = now()
      WHERE id = $1
        AND ai_action_items -> $2::int IS NOT NULL
        AND ai_action_items -> $2::int ->> 'taskId' IS NULL
      RETURNING (ai_action_items -> $2::int ->> 'taskId')::int AS "taskId"`,
    [callId, index, taskId],
  );
  if (rows.length) return rows[0].taskId;
  // Zero rows → the call/item is gone, or someone linked it first. Report the
  // EFFECTIVE id so the caller can drop its duplicate task.
  const { rows: cur } = await c.query<{ taskId: number | null }>(
    `SELECT (ai_action_items -> $2::int ->> 'taskId')::int AS "taskId" FROM calls WHERE id = $1`,
    [callId, index],
  );
  return cur[0]?.taskId ?? null;
}
