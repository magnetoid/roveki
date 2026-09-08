import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, AuthError } from "@/lib/session";
import { parseBody } from "@/lib/net/parse-body";
import { getClient } from "@/db";
import { getCustomerProfile } from "@/lib/crm/customer-profile";
import { aiConfigured, draftMessage } from "@/lib/crm/ai-summary";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { personalMailboxViewer, visibleMailboxSql } from "@/lib/email/accounts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Pure laxness mirror of the old cast — no runtime checks; the route's own
// trims/fallbacks/400s keep behaving exactly as before.
const draftSchema = z
  .object({
    customerKey: z.custom<string>().optional(),
    channel: z.custom<string>().optional(),
    intent: z.custom<string>().optional(),
  })
  .passthrough();

/** AI-drafted reply suggestion for an inbox conversation (read-only — the user
 * edits + sends). Uses the customer profile + their latest inbound message. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    // Graceful-off + ceiling, like every other AI route: no provider → clear 503
    // (not a raw 502 from a failed model call), and drafts are metered per user.
    if (!(await aiConfigured())) {
      return NextResponse.json({ error: "AI isn't configured. Add a provider in Settings → AI APIs." }, { status: 503 });
    }
    const limited = await aiRateLimit(user.id, "inbox-draft");
    if (limited) return limited;
    const parsed = await parseBody(req, draftSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const customerKey = b.customerKey?.trim();
    const channel = b.channel || "email";
    if (!customerKey) return NextResponse.json({ error: "customerKey required" }, { status: 400 });

    const profile = await getCustomerProfile(customerKey);
    if (!profile) return NextResponse.json({ error: "Unknown customer" }, { status: 404 });

    let intent = b.intent?.trim();
    if (!intent) {
      // Only draft from a message this user is allowed to see — a private-mailbox
      // inbound must never be quoted into a non-owner's draft.
      const vis = visibleMailboxSql(personalMailboxViewer(user), "mailbox_id");
      const { rows } = await getClient().query(
        `select body from messages where customer_key = $1 and direction = 'in' and ${vis} order by id desc limit 1`,
        [customerKey],
      );
      const lastInbound = (rows[0]?.body as string | undefined) ?? "";
      intent = lastInbound
        ? `Reply helpfully and specifically to the customer's latest message: "${lastInbound.slice(0, 600)}"`
        : "Write a warm, helpful follow-up message.";
    }

    const draft = await draftMessage(profile, { channel, tags: [], intent });
    return NextResponse.json({ draft });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const msg = err instanceof Error ? err.message : "draft failed";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
