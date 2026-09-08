/**
 * Manual call logging — record a call that already happened against a contact.
 * A logged call is a `messages` row (channel='call', direction='out') carrying
 * the outcome disposition + optional note, so it shows in Conversations, the
 * contact timeline, and counts toward "last contacted" exactly like a Twilio
 * call or an email. An optional follow-up creates a normal callback task.
 *
 * NOT consent-gated: it records reality (including "they said don't call"), it
 * doesn't initiate contact — unlike placeCall/sendEmail.
 */
import { getDb } from "@/db";
import { messages, tasks } from "@/db/schema";
import { CALL_OUTCOME_VALUES, callOutcomeLabel } from "@/lib/crm/constants";
import { audit } from "@/lib/audit";

export class CallLogError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "CallLogError";
    this.status = status;
  }
}

export interface LogCallInput {
  customerKey: string;
  outcome: string;
  note?: string | null;
  direction?: "out" | "in";
  /** ISO datetime — when set, a follow-up callback task is created. */
  followUpAt?: string | null;
  /** For the follow-up task title / message reference (caller passes what it has). */
  contactName?: string | null;
  contactPhone?: string | null;
}

export interface LogCallResult {
  messageId: number;
  taskId: number | null;
}

export async function logManualCall(input: LogCallInput, userId: number): Promise<LogCallResult> {
  const customerKey = (input.customerKey ?? "").trim().toLowerCase();
  if (!customerKey) throw new CallLogError("A contact is required.");
  if (!CALL_OUTCOME_VALUES.includes(input.outcome)) throw new CallLogError("Pick a call outcome.");

  const direction = input.direction === "in" ? "in" : "out";
  const note = (input.note ?? "").trim() || null;
  const label = callOutcomeLabel(input.outcome);
  const body = note ? `Call — ${label}: ${note}` : `Call — ${label}`;

  const db = await getDb();
  const [msg] = await db
    .insert(messages)
    .values({
      customerKey,
      channel: "call",
      direction,
      toAddr: input.contactPhone ?? null,
      body,
      status: "sent", // an outbound touch that happened; the outcome carries the disposition
      outcome: input.outcome,
      userId,
    })
    .returning({ id: messages.id });

  let taskId: number | null = null;
  const due = input.followUpAt ? new Date(input.followUpAt) : null;
  if (due && !Number.isNaN(due.getTime())) {
    const name = (input.contactName ?? "").trim() || customerKey;
    const [task] = await db
      .insert(tasks)
      .values({
        customerKey,
        title: `Call back ${name}`,
        type: "callback",
        priority: "normal",
        status: "open",
        dueAt: due,
        assignedUserId: userId,
        createdBy: userId,
        body: note,
      })
      .returning({ id: tasks.id });
    taskId = task?.id ?? null;
  }

  await audit({
    userId,
    action: "call.log",
    entity: "customer",
    entityId: customerKey,
    detail: { outcome: input.outcome, direction, followUp: Boolean(taskId) },
  });

  return { messageId: msg.id, taskId };
}
