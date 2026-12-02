import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { learnContactFromDraft } from "@/lib/crm/contact-learn";
import {
  getDraftView,
  updateDraft,
  deleteDraft,
  setUserDraftStatus,
  draftSchema,
  USER_DRAFT_STATUSES,
  type DraftStatus,
} from "@/lib/crm/order-drafts";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

const patchSchema = draftSchema.extend({
  status: z.enum(USER_DRAFT_STATUSES).optional(),
});

function parseId(v: string): number | null {
  const id = Number(v);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    await requireRole(...ROLE_SETS.commerceSalesUp);
    const id = parseId((await ctx.params).id);
    if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });
    const draft = await getDraftView(id);
    if (!draft) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json({ draft });
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] get failed:" });
  }
}

/**
 * Edit a draft. Content edits apply only while the draft is still an editable
 * 'draft': once it is 'sending' (a store order is being created for it) or 'sent'
 * (one exists), changing the lines or the customer would make the CRM's quote
 * disagree with what the customer is actually charged. A status change is allowed
 * on anything except 'sending', whose flag is the store write's idempotency claim.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireRole(...ROLE_SETS.commerceSalesUp);
    const id = parseId((await ctx.params).id);
    if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });
    const before = await getDraftView(id);
    if (!before) return NextResponse.json({ error: "not found" }, { status: 404 });

    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const { status, ...fields } = parsed.data;

    if (Object.keys(fields).length > 0 && !(await updateDraft(id, fields))) {
      return NextResponse.json(
        {
          error:
            before.status === "sending"
              ? "This draft is being sent to the store right now — wait for that to finish before editing it."
              : "This draft can no longer be edited: it has already been sent to the store. Duplicate it to make changes.",
          reason: "not_editable",
        },
        { status: 409 },
      );
    }
    if (status && !(await setUserDraftStatus(id, status as DraftStatus))) {
      return NextResponse.json(
        { error: "This draft is being sent to the store right now — its status can't be changed.", reason: "sending" },
        { status: 409 },
      );
    }
    // Remember an address typed here, so the next quote for this customer isn't
    // blank again. Fills ONLY empty fields on their contact record — see
    // learnContactFromDraft — so a one-off delivery elsewhere can never rewrite
    // an address the CRM already holds.
    //
    // Deliberately after the draft is saved and outside its success path: the
    // operator's edit is the thing that matters, and failing to remember must
    // not fail the save. It is NOT swallowed silently, though — a blanket
    // `.catch(() => {})` here would hide a broken write for as long as nobody
    // noticed their addresses weren't sticking.
    let learned: string[] = [];
    if ("shippingAddress" in fields) {
      const after = await getDraftView(id);
      // NOT when the customer changed in this same save.
      //
      // Retargeting a quote — clearing the email and typing a different one —
      // leaves the previous customer's address in the form until it is replaced.
      // Saving at that moment would file person A's address against person B,
      // permanently, pinned against the store sync, on a record that had no
      // address to correct it. "Only fills blanks" is what makes learning safe,
      // and it is exactly no protection here: the new customer's blanks are
      // precisely what get filled with the wrong data.
      const switchedCustomer =
        "customerKey" in fields && (before.customerKey ?? null) !== (after?.customerKey ?? null);
      if (switchedCustomer) {
        console.warn("[order-drafts] customer changed in this save — not learning the address onto the new contact");
      } else {
        try {
          ({ learned } = await learnContactFromDraft(after?.customerKey, after?.shippingAddress ?? null));
        } catch (err) {
          console.error("[order-drafts] couldn't remember the address on the contact:", err);
        }
      }
    }
    await audit({
      userId: user.id,
      action: "order_draft.update",
      entity: "order_draft",
      entityId: String(id),
      detail: { status: status ?? null, ...(learned.length ? { learnedContactFields: learned } : {}) },
    });
    return NextResponse.json({ draft: await getDraftView(id) });
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] update failed:" });
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireRole(...ROLE_SETS.commerceSalesUp);
    const id = parseId((await ctx.params).id);
    if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (!(await deleteDraft(id))) {
      // Either it's gone already, or it's mid-send — deleting that would orphan a
      // real store order (and its pay-link) that the customer can still pay.
      const cur = await getDraftView(id);
      if (!cur) return NextResponse.json({ ok: true });
      return NextResponse.json(
        { error: "This draft is being sent to the store right now — it can't be deleted.", reason: "sending" },
        { status: 409 },
      );
    }
    await audit({ userId: user.id, action: "order_draft.delete", entity: "order_draft", entityId: String(id) });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] delete failed:" });
  }
}
