/**
 * Calls (Calls plugin) — DB layer + orchestration. A call is operator-first:
 * we ring the operator, the bridge TwiML dials the client with dual-channel
 * recording, webhooks drive status → recording → transcript, and a completed
 * call is mirrored into `messages` (channel='call') so it shows up in
 * Conversations and the customer timeline — transcript text included, which
 * is what makes calls searchable.
 */
import { and, desc, eq, ilike, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { calls, customerMetrics, messages, type CallRow } from "@/db/schema";
import { getCredentials, publicAppUrl, isSimulationMode, getVoiceSettings } from "@/lib/settings";
import { canContact, contactReasonMessage, consentKeyForPhone } from "@/lib/messaging/consent";
import { normalizePhoneE164 } from "@/lib/validate";
import { escapeLike } from "@/lib/crm/contact-search";
import {
  startBridgeCall,
  endCall,
  ensureViService,
  createTranscript,
  getTranscriptStatus,
  fetchTranscriptText,
} from "@/lib/twilio/voice";

export class CallError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "CallError";
    this.status = status;
  }
}

const TERMINAL = ["completed", "busy", "no-answer", "failed", "canceled"];

/** Base URL + shared secret for the public voice webhooks. */
async function webhookBase(): Promise<{ app: string; key: string }> {
  const app = publicAppUrl();
  if (!app) throw new CallError("APP_URL is not set — voice webhooks need a public URL.", 503);
  const c = await getCredentials();
  if (!c.inboundWebhookSecret) {
    throw new CallError("Set the inbound webhook secret (Settings → Connectors) before making calls.", 503);
  }
  return { app, key: c.inboundWebhookSecret };
}

export interface PlaceCallInput {
  customerKey?: string | null;
  clientNumber: string;
  operatorNumber: string;
}

/** Start an operator-first bridge call. Returns the pending call row. */
export async function placeCall(input: PlaceCallInput, userId: number): Promise<CallRow> {
  const client = normalizePhoneE164(input.clientNumber);
  const operator = normalizePhoneE164(input.operatorNumber);
  if (!client) throw new CallError("Enter the client's phone number in international format (+44…).", 400);
  if (!operator) throw new CallError("Enter your own phone number in international format (+44…).", 400);
  if (client === operator) throw new CallError("Client and operator numbers are the same.", 400);

  // Consent gate (§10/§23): a call is the most intrusive channel, so an opted-out
  // ("Do not contact") customer must be blocked here just like SMS/email are.
  // Gate on BOTH the supplied contact AND the dialled number's own contact:
  // passing a mismatched (non-opted-out) customerKey must not let a caller bypass
  // the DIALLED number's do-not-contact state. Block if EITHER is opted out.
  const phoneKey = await consentKeyForPhone(client);
  const consentKeys = [...new Set([input.customerKey, phoneKey].filter(Boolean) as string[])];
  for (const key of consentKeys) {
    const gate = await canContact(key, "call");
    if (!gate.ok && gate.reason) throw new CallError(contactReasonMessage(gate.reason), 403);
  }

  const { app, key } = await webhookBase();
  const db = await getDb();
  const [row] = await db
    .insert(calls)
    .values({
      customerKey: input.customerKey ?? null,
      userId,
      operatorNumber: operator,
      clientNumber: client,
    })
    .returning();

  // Simulation mode: don't place a real call. Mark it terminal so it doesn't hang
  // waiting on Twilio status webhooks that will never fire.
  if (await isSimulationMode()) {
    const [sim] = await db
      .update(calls)
      .set({ twilioCallSid: "simulated", fromNumber: operator, status: "simulated", updatedAt: new Date() })
      .where(eq(calls.id, row.id))
      .returning();
    return sim;
  }

  try {
    const voice = await getVoiceSettings();
    const q = `key=${encodeURIComponent(key)}&call=${row.id}`;
    const { callSid, from } = await startBridgeCall({
      operatorNumber: operator,
      bridgeUrl: `${app}/api/webhooks/voice/bridge?${q}`,
      statusUrl: `${app}/api/webhooks/voice/status?${q}&leg=parent`,
      timeout: voice.ringTimeout,
      amd: voice.amd,
    });
    const [updated] = await db
      .update(calls)
      .set({ twilioCallSid: callSid, fromNumber: from, status: "ringing", updatedAt: new Date() })
      .where(eq(calls.id, row.id))
      .returning();
    return updated;
  } catch (e) {
    await db
      .update(calls)
      .set({ status: "failed", error: e instanceof Error ? e.message : "failed to start", updatedAt: new Date() })
      .where(eq(calls.id, row.id));
    throw e;
  }
}

export async function getCallById(id: number): Promise<CallRow | null> {
  const db = await getDb();
  const [row] = await db.select().from(calls).where(eq(calls.id, id)).limit(1);
  return row ?? null;
}

function humanDuration(sec: number | null): string {
  if (!sec || sec <= 0) return "0s";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m}m ${s}s` : `${s}s`;
}

/** Mirror a finished call into messages so it appears in Conversations and the
 * customer timeline. The body starts as a summary line; the transcript
 * replaces it when transcription completes. */
async function mirrorToMessages(row: CallRow): Promise<void> {
  if (row.messageId) return;
  const db = await getDb();
  const outcome =
    row.status === "completed"
      ? `Phone call — ${humanDuration(row.durationSec)}`
      : `Phone call ${row.status.replace(/-/g, " ")}`;
  const [msg] = await db
    .insert(messages)
    .values({
      customerKey: row.customerKey,
      channel: "call",
      direction: "out",
      toAddr: row.clientNumber,
      fromAddr: row.fromNumber,
      body: outcome,
      status: row.status === "completed" ? "sent" : "failed",
      externalId: row.twilioCallSid,
      userId: row.userId,
    })
    .returning();
  // Claim the message slot atomically — if a concurrent terminal callback
  // (parent + child arriving together) already mirrored this call, drop our
  // duplicate instead of leaving two 'call' rows in the timeline.
  const claimed = await db
    .update(calls)
    .set({ messageId: msg.id, updatedAt: new Date() })
    .where(and(eq(calls.id, row.id), isNull(calls.messageId)))
    .returning({ id: calls.id });
  if (claimed.length === 0) {
    await db.delete(messages).where(eq(messages.id, msg.id));
  }
}

/** Apply a Twilio status callback. `leg` is parent (operator) or child (client). */
export async function applyCallStatus(
  callId: number,
  leg: "parent" | "child",
  params: { CallStatus?: string; CallDuration?: string },
): Promise<void> {
  const row = await getCallById(callId);
  if (!row || TERMINAL.includes(row.status)) return;
  const db = await getDb();
  const status = (params.CallStatus ?? "").toLowerCase();
  const set: Partial<typeof calls.$inferInsert> = { updatedAt: new Date() };

  if (leg === "child") {
    if (status === "initiated" || status === "ringing") set.status = "ringing";
    else if (status === "answered" || status === "in-progress") {
      set.status = "in-progress";
      set.startedAt = row.startedAt ?? new Date();
    } else if (TERMINAL.includes(status)) {
      set.status = status;
      set.endedAt = new Date();
      const dur = parseInt(params.CallDuration ?? "", 10);
      if (Number.isFinite(dur)) set.durationSec = dur;
    }
  } else if (leg === "parent" && TERMINAL.includes(status)) {
    // Operator leg ended. If the client leg never reported, close the row —
    // e.g. the operator never answered, so no child status ever fires.
    set.status = row.status === "in-progress" ? "completed" : status === "completed" ? "no-answer" : status;
    set.endedAt = new Date();
    // Capture duration from the parent leg too: callback ordering isn't
    // guaranteed, so if the parent's terminal event wins the race the child
    // branch never runs and the duration would otherwise be lost ("0s").
    if (row.durationSec == null) {
      const dur = parseInt(params.CallDuration ?? "", 10);
      if (Number.isFinite(dur)) set.durationSec = dur;
    }
  }

  if (Object.keys(set).length === 1) return;
  const [updated] = await db.update(calls).set(set).where(eq(calls.id, callId)).returning();
  if (updated && TERMINAL.includes(updated.status)) await mirrorToMessages(updated);
}

/** Store the finished recording and kick off transcription (best-effort — a
 * failed transcription never loses the recording). */
export async function attachRecording(
  callId: number,
  rec: { recordingSid: string; recordingUrl: string; durationSec: number | null },
): Promise<void> {
  const db = await getDb();
  const [row] = await db
    .update(calls)
    .set({
      recordingSid: rec.recordingSid,
      recordingUrl: rec.recordingUrl,
      recordingDurationSec: rec.durationSec,
      updatedAt: new Date(),
    })
    .where(eq(calls.id, callId))
    .returning();
  if (!row) return;

  // Transcription can be turned off (Settings → Twilio) — the recording is still
  // stored above; we just don't kick off Voice Intelligence.
  if (!(await getVoiceSettings()).transcription) return;

  try {
    const { app, key } = await webhookBase();
    const serviceSid = await ensureViService(`${app}/api/webhooks/voice/transcript?key=${encodeURIComponent(key)}`);
    const transcriptSid = await createTranscript(serviceSid, rec.recordingSid);
    await db
      .update(calls)
      .set({ transcriptSid, transcriptStatus: "pending", updatedAt: new Date() })
      .where(eq(calls.id, callId));
  } catch (e) {
    console.error("[calls] transcription start failed:", e);
    await db
      .update(calls)
      .set({
        transcriptStatus: "failed",
        error: e instanceof Error ? e.message : "transcription failed",
        updatedAt: new Date(),
      })
      .where(eq(calls.id, callId));
  }
}

/** Pull the finished transcript text in and update the mirrored message so the
 * conversation feed (and search) carries the full text. Then run the AI
 * insight pass (summary / action items / follow-up draft) best-effort. */
export async function completeTranscript(transcriptSid: string): Promise<void> {
  const db = await getDb();
  const [row] = await db.select().from(calls).where(eq(calls.transcriptSid, transcriptSid)).limit(1);
  if (!row || row.transcriptStatus === "done") return;
  const text = await fetchTranscriptText(transcriptSid);
  await db
    .update(calls)
    .set({ transcript: text || null, transcriptStatus: text ? "done" : "failed", updatedAt: new Date() })
    .where(eq(calls.id, row.id));
  // The transcript stays on the call row (searchable in the Calls view); the
  // mirrored conversation entry keeps its compact "Phone call — 3m 42s" summary
  // and links out to the call, rather than dumping the full transcript inline.
  if (text && (await getVoiceSettings()).aiInsights) {
    // Lazy import avoids loading the AI stack on every calls-module import.
    const { analyzeCall } = await import("@/lib/calls/call-insights");
    await analyzeCall(row.id).catch((e) => console.error("[calls] insight pass failed:", e));
  }
}

/** Webhook-miss fallback: poll a few pending transcripts older than a minute.
 * Called opportunistically from the calls list API. */
export async function refreshPendingTranscripts(max = 3): Promise<void> {
  const db = await getDb();
  const cutoff = new Date(Date.now() - 60_000);
  const pending = await db
    .select()
    .from(calls)
    .where(and(eq(calls.transcriptStatus, "pending"), isNotNull(calls.transcriptSid), lt(calls.updatedAt, cutoff)))
    .orderBy(desc(calls.updatedAt))
    .limit(max);
  // Each pending call polls Twilio independently — poll them concurrently. Errors
  // are swallowed per-row so one failure never blocks the others.
  await Promise.all(
    pending.map(async (row) => {
      try {
        const status = await getTranscriptStatus(row.transcriptSid!);
        if (status === "completed") await completeTranscript(row.transcriptSid!);
        else if (status === "failed" || status === "canceled") {
          await db
            .update(calls)
            .set({ transcriptStatus: "failed", updatedAt: new Date() })
            .where(eq(calls.id, row.id));
        }
      } catch (e) {
        console.error("[calls] transcript poll failed:", e);
      }
    }),
  );
}

export interface CallView extends CallRow {
  customerName: string | null;
}

/** List calls, newest first; `q` searches transcripts, numbers and names. */
export async function listCalls(opts: { q?: string; customerKey?: string; limit?: number } = {}): Promise<CallView[]> {
  const db = await getDb();
  const q = opts.q?.trim();
  const filters = [
    opts.customerKey ? eq(calls.customerKey, opts.customerKey) : undefined,
    q
      ? or(
          ilike(calls.transcript, `%${escapeLike(q)}%`),
          ilike(calls.clientNumber, `%${escapeLike(q)}%`),
          ilike(customerMetrics.firstName, `%${escapeLike(q)}%`),
          ilike(customerMetrics.lastName, `%${escapeLike(q)}%`),
        )
      : undefined,
  ].filter(Boolean);

  const rows = await db
    .select({
      call: calls,
      firstName: customerMetrics.firstName,
      lastName: customerMetrics.lastName,
    })
    .from(calls)
    .leftJoin(customerMetrics, eq(customerMetrics.customerKey, calls.customerKey))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(calls.createdAt))
    .limit(Math.min(opts.limit ?? 100, 300));

  return rows.map((r) => ({
    ...r.call,
    customerName: [r.firstName, r.lastName].filter(Boolean).join(" ") || null,
  }));
}

export async function countCalls(): Promise<number> {
  const db = await getDb();
  const [row] = await db.select({ c: sql<number>`count(*)::int` }).from(calls);
  return row?.c ?? 0;
}

/** Any call still moving? The UI polls while true. */
export async function hasActiveCalls(): Promise<boolean> {
  const db = await getDb();
  const [row] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(calls)
    .where(inArray(calls.status, ["initiated", "ringing", "in-progress"]));
  return (row?.c ?? 0) > 0;
}

const LIVE_STATUSES = ["initiated", "ringing", "in-progress"];

/** Live calls for ONE operator (their own) — powers the global Call HUD, which
 * is scoped per-user so a call is only surfaced to the person who placed it. */
export async function listActiveCallsForUser(userId: number): Promise<CallView[]> {
  const db = await getDb();
  const rows = await db
    .select({ call: calls, firstName: customerMetrics.firstName, lastName: customerMetrics.lastName })
    .from(calls)
    .leftJoin(customerMetrics, eq(customerMetrics.customerKey, calls.customerKey))
    .where(and(eq(calls.userId, userId), inArray(calls.status, LIVE_STATUSES)))
    .orderBy(desc(calls.createdAt))
    .limit(5);
  return rows.map((r) => ({
    ...r.call,
    customerName: [r.firstName, r.lastName].filter(Boolean).join(" ") || null,
  }));
}

/** Hang up a live call via Twilio. Authorization is the caller's responsibility.
 * Idempotent: a simulated/terminal call is a no-op, and a Twilio "already ended"
 * error is swallowed — the status webhook is the source of truth and the HUD
 * re-polls, so a best-effort request is enough. */
export async function hangUpCall(callId: number): Promise<void> {
  const row = await getCallById(callId);
  if (!row || !row.twilioCallSid || row.twilioCallSid === "simulated") return;
  if (TERMINAL.includes(row.status)) return;
  try {
    await endCall(row.twilioCallSid);
  } catch (e) {
    console.error("[calls] hangup (call likely already ended):", e instanceof Error ? e.message : e);
  }
}
