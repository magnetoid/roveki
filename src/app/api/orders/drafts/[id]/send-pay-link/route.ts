import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { customerContact, wooOrders } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS, canSeeCommerce } from "@/lib/roles";
import { getRoleAccess } from "@/lib/settings";
import { getBranding } from "@/lib/settings/branding";
import { foreignLinks, isPayableStatus, payLinkBody, payLinkSubject } from "@/lib/orders/pay-link-message";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { rateLimit } from "@/lib/redis";
import { getDraftView } from "@/lib/crm/order-drafts";
import { sendEmail, sendSms, type SendResult } from "@/lib/messaging";
import { deliverOutbound } from "@/lib/messaging/deliver";
import { canContact, consentKeyForEmail, consentKeyForPhone, contactReasonMessage } from "@/lib/messaging/consent";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  channel: z.enum(["email", "sms"]),
  to: z.string().max(200).optional(),
  subject: z.string().max(300).optional(),
  body: z.string().min(1).max(5000),
});

function parseId(v: string): number | null {
  const id = Number(v);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Send the customer the pay-link for the store order this draft became.
 *
 * The link is never taken from the request — only the one persisted when the
 * store created the order (already origin-checked against the configured store
 * at that point) — and the outgoing text must contain it verbatim. So this route
 * can deliver the store's payment page and nothing else: it can't be turned into
 * a way to send an arbitrary link to a customer under the CRM's name.
 *
 * The send goes through `deliverOutbound`, so it lands in the customer's
 * timeline exactly like any other message, queued-row-first.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    if (!canSeeCommerce(user.role, await getRoleAccess())) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const parsed = await parseBody(req, bodySchema);
    if (!parsed.ok) return parsed.response;
    const { channel } = parsed.data;
    const id = parseId((await ctx.params).id);
    if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });

    const draft = await getDraftView(id);
    if (!draft) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (!draft.payUrl || !draft.wooOrderId) {
      return NextResponse.json(
        { error: "There's no payment link yet — create the order in your store first." },
        { status: 409 },
      );
    }

    // Don't send a link to a page that will refuse it. WooCommerce only accepts
    // payment while the order still needs it, so an order created as "already
    // paid" (or since cancelled) would hand the customer a dead end. The mirror
    // may not have synced the brand-new order yet — absence isn't evidence of a
    // bad status, so an unsynced order is allowed through.
    const db = await getDb();
    const [mirrored] = await db
      .select({ status: wooOrders.status })
      .from(wooOrders)
      .where(eq(wooOrders.id, draft.wooOrderId))
      .limit(1);
    if (mirrored && !isPayableStatus(mirrored.status)) {
      return NextResponse.json(
        {
          error: `Order #${draft.wooOrderId} isn't awaiting payment (it's marked “${mirrored.status}”), so the payment page would refuse it.`,
        },
        { status: 409 },
      );
    }

    // The operator may reword the message freely, but every link in it has to be
    // the store's own. A substring test wouldn't establish that — a redirector
    // can carry the pay-link in its query string and still land the customer
    // somewhere else.
    const body = parsed.data.body.trim();
    if (!body.includes(draft.payUrl)) {
      return NextResponse.json(
        { error: "The message must contain the payment link — put it back, or reset the wording." },
        { status: 400 },
      );
    }
    const foreign = foreignLinks(body, draft.payUrl);
    if (foreign.length) {
      return NextResponse.json(
        { error: `Only links to your store can go in this message. Remove: ${foreign[0]}` },
        { status: 400 },
      );
    }
    // Twilio hard-caps at 1600 characters — fail fast with a clear reason rather
    // than surfacing a raw provider error (mirrors the inbox send route).
    if (channel === "sms" && body.length > 1600) {
      return NextResponse.json({ error: "Message is too long for SMS (1600 characters max)." }, { status: 400 });
    }

    // Recipient: what the operator typed, else what we hold for the customer.
    let to = parsed.data.to?.trim() ?? "";
    if (channel === "email") {
      to = to || draft.customerKey || "";
      if (!to.includes("@")) {
        return NextResponse.json({ error: "No email address for this customer." }, { status: 400 });
      }
    } else {
      if (!to && draft.customerKey) {
        const [row] = await db
          .select({ phone: customerContact.phone })
          .from(customerContact)
          .where(eq(customerContact.customerKey, draft.customerKey))
          .limit(1);
        to = row?.phone ?? "";
      }
      if (!to) return NextResponse.json({ error: "No phone number on file for this customer." }, { status: 400 });
    }

    // The exact message this route would send unedited. Used below to decide
    // whether a marketing opt-out applies: the exemption belongs to the standard
    // service message, not to whatever text the caller supplies.
    const branding = await getBranding();
    const template = payLinkBody(
      { orderId: draft.wooOrderId, payUrl: draft.payUrl, customerName: draft.customerName, brandName: branding.brandName },
      channel,
    );
    const isTemplate =
      body === template.trim() &&
      (channel !== "email" ||
        !parsed.data.subject?.trim() ||
        parsed.data.subject.trim() ===
          payLinkSubject({ orderId: draft.wooOrderId, payUrl: draft.payUrl }));

    // §10/§23 — gate on the draft's customer AND on whoever the typed address
    // actually resolves to, so a retyped recipient can't sidestep their own
    // opt-out.
    //
    // POLICY: "Do not contact" always blocks — it's an instruction about all
    // contact. A marketing email unsubscribe does NOT cover the standard
    // pay-link message, because paying for an order you placed isn't marketing;
    // but that exemption holds only while the message IS that standard one.
    // Once the operator rewords it, this route is just another way to email a
    // customer, and an unsubscribe blocks it exactly as it would in the inbox.
    const keys = new Set<string>();
    if (draft.customerKey) keys.add(draft.customerKey);
    const typedKey = channel === "email" ? await consentKeyForEmail(to) : await consentKeyForPhone(to);
    if (typedKey) keys.add(typedKey);
    for (const key of keys) {
      const gate = await canContact(key, channel);
      if (!gate.ok && gate.reason === "do_not_contact") {
        return NextResponse.json({ error: contactReasonMessage(gate.reason) }, { status: 403 });
      }
      if (!gate.ok && gate.reason === "unsubscribed" && !isTemplate) {
        return NextResponse.json(
          {
            error:
              "This customer is unsubscribed from email. You can still send them the standard payment-link message — click “Reset wording” — but not a rewritten one.",
          },
          { status: 403 },
        );
      }
    }

    // The customer should not be pinged about the same order over and over,
    // whoever clicks it — so the limit is per DRAFT, not per user.
    if (!(await rateLimit(`paylink:draft:${id}`, 5, 600)).ok) {
      return NextResponse.json(
        { error: "This pay-link has been sent several times just now — give it a few minutes." },
        { status: 429 },
      );
    }

    const subject = channel === "email" ? parsed.data.subject?.trim() || `Your order #${draft.wooOrderId}` : null;
    const resolvedTo = to;
    const doSend: () => Promise<SendResult> =
      channel === "email" ? () => sendEmail(resolvedTo, subject!, body) : () => sendSms(resolvedTo, body);

    // File it under whoever the RECIPIENT resolves to, preferring that over the
    // draft's own key. Two reasons: the draft can carry a key that was merged
    // away (the surviving contact would otherwise never see this message — nor
    // would a GDPR export or erasure run for them), and a draft with no contact
    // at all can still be sent to a known customer, which belongs on their
    // timeline. Falls back to the draft's key, then to unattributed.
    const filedKey = typedKey ?? draft.customerKey ?? null;
    const result = await deliverOutbound(
      { customerKey: filedKey, channel, direction: "out", toAddr: resolvedTo, subject, body, userId: user.id },
      doSend,
    );
    await audit({
      userId: user.id,
      action: "order_draft.send_pay_link",
      entity: "order_draft",
      entityId: String(id),
      detail: { channel, to: resolvedTo, wooOrderId: draft.wooOrderId, ok: result.ok, reworded: !isTemplate },
    });

    if (!result.ok) return NextResponse.json({ error: result.error ?? "Send failed." }, { status: 502 });
    // `filed` tells the UI whether it can honestly claim the message is on a
    // customer's timeline — an unmatched address isn't on anyone's.
    return NextResponse.json({ ok: true, to: resolvedTo, filed: Boolean(filedKey) });
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] send pay-link failed:" });
  }
}
