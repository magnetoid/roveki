import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { getClient } from "@/db";
import { OUTBOUND_CHANNELS } from "@/lib/channels";
import { canContact, type ContactReason } from "@/lib/messaging/consent";

export const dynamic = "force-dynamic";

/**
 * Read-only consent preflight for the new-message composer.
 *
 * Before this, a "Do not contact" tag was discovered as a 403 toast AFTER the
 * operator had picked a channel, written the message and pressed Send. The
 * decision was always available — `canContact()` is the same gate the send route
 * runs — it just wasn't asked until it was too late to be useful.
 *
 * STRICTLY A HINT. `POST /api/inbox/send` still runs `canContact()` for both the
 * staged customer and the typed recipient at send time, and nothing here lets
 * that be skipped: consent can change between opening a composer and pressing
 * Send, and a preflight that returned `ok` is not permission.
 *
 * Read-only in the charter sense too: `canContact` may re-read a stale Omnisend
 * status, which is a GET. Nothing in this path writes a tag or a segment.
 *
 * Gate: `requireUser`, the same gate `/api/customers/search` and
 * `/api/inbox/send` carry — this answers a question about a contact the caller
 * can already open, and refusing it below the gate on the send it precedes would
 * only hide the reason a send is about to fail.
 */
export async function GET(req: Request) {
  try {
    await requireUser();
    const customerKey = (new URL(req.url).searchParams.get("customerKey") ?? "").trim();
    if (!customerKey) return NextResponse.json({ error: "customerKey is required." }, { status: 400 });

    // A Telegram send is addressed by the chat id from the customer's last
    // inbound message (the webhook stores it in to_addr) — exactly what the send
    // route falls back to. Its absence is the real "can we reach them on
    // Telegram?" predicate; a phone number is not one.
    const { rows } = await getClient().query<{ to_addr: string | null }>(
      `select to_addr from messages
        where customer_key = $1 and channel = 'telegram' and direction = 'in'
        order by created_at desc limit 1`,
      [customerKey],
    );
    const telegramChatId = rows[0]?.to_addr ?? null;

    // Bounded by OUTBOUND_CHANNELS (4). Sequential rather than parallel because
    // canContact re-reads the same tag list each time and may refresh a stale
    // Omnisend status — four concurrent refreshes of one contact would be four
    // identical GETs against Omnisend.
    const consent: Record<string, { ok: boolean; reason: ContactReason | null }> = {};
    for (const channel of OUTBOUND_CHANNELS) {
      const gate = await canContact(customerKey, channel);
      consent[channel] = { ok: gate.ok, reason: gate.reason ?? null };
    }

    return NextResponse.json({ customerKey, telegramChatId, consent });
  } catch (err) {
    return handleApiError(err, { tag: "[inbox/reachability] failed:" });
  }
}
