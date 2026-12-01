import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { learnContactFromDraft } from "@/lib/crm/contact-learn";
import { createDraft, listDraftViews, draftSchema, DRAFT_STATUSES, type DraftStatus } from "@/lib/crm/order-drafts";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    await requireRole(...ROLE_SETS.commerceSalesUp);
    const raw = new URL(req.url).searchParams.get("status");
    const status = raw && (DRAFT_STATUSES as readonly string[]).includes(raw) ? (raw as DraftStatus) : undefined;
    return NextResponse.json({ drafts: await listDraftViews(status ? { status } : undefined) });
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] list failed:" });
  }
}

export async function POST(req: Request) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireRole(...ROLE_SETS.commerceSalesUp);
    const parsed = await parseBody(req, draftSchema);
    if (!parsed.ok) return parsed.response;

    const id = await createDraft(parsed.data, user.id);
    // Remember an address typed here, exactly as the PATCH path does.
    //
    // This was wired into PATCH only, so it missed the case the feature exists
    // for: a brand-new quote for a customer the CRM has never shipped to saves
    // through POST, not PATCH. The operator typed the address, it went onto the
    // order, and the next quote for that person was blank again — which is the
    // original complaint, still true for first saves.
    //
    // Same shape as there: never allowed to fail the save, never swallowed.
    let learned: string[] = [];
    try {
      ({ learned } = await learnContactFromDraft(parsed.data.customerKey, parsed.data.shippingAddress ?? null));
    } catch (err) {
      console.error("[order-drafts] couldn't remember the address on the contact:", err);
    }
    await audit({
      userId: user.id,
      action: "order_draft.create",
      entity: "order_draft",
      entityId: String(id),
      detail: {
        items: parsed.data.items?.length ?? 0,
        customerKey: parsed.data.customerKey ?? null,
        ...(learned.length ? { learnedContactFields: learned } : {}),
      },
    });
    return NextResponse.json({ id });
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] create failed:" });
  }
}
