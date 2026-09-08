/** Durable outbound delivery (audit E8). */
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { messages } from "@/db/schema";
import type { SendResult } from "@/lib/messaging";

type OutboundValues = Omit<typeof messages.$inferInsert, "status" | "externalId" | "error">;

/**
 * Send an outbound message with the durable record written FIRST: the row is
 * committed as status='queued' before the provider is called, then promoted to
 * sent/failed. Previously the insert came after the provider call, so a crash or
 * function timeout in between left a delivered message with no trace in the
 * timeline — which read as "not sent" and invited a duplicate resend. A row
 * stuck on 'queued' now marks exactly that interrupted window. The provider
 * status callback matches on external_id, which is only set here after the
 * provider accepts, so it can never race ahead of this row existing.
 */
export async function deliverOutbound(values: OutboundValues, send: () => Promise<SendResult>): Promise<SendResult> {
  const db = await getDb();
  const [row] = await db
    .insert(messages)
    .values({ ...values, status: "queued" })
    .returning({ id: messages.id });
  let result: SendResult;
  try {
    result = await send();
  } catch (err) {
    // The send helpers are graceful-off and shouldn't throw — but an unexpected
    // throw must still land on the row, not strand it as 'queued' forever.
    result = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  await db
    .update(messages)
    .set({
      status: result.ok ? "sent" : "failed",
      externalId: result.id ?? null,
      error: result.ok ? null : (result.error ?? "send failed"),
    })
    .where(eq(messages.id, row.id));
  return result;
}
