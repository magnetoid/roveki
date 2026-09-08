import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { atLeastRole } from "@/lib/roles";
import { addTag, removeTag } from "@/lib/crm/tags";
import { DO_NOT_CONTACT_TAG, EMAIL_UNSUBSCRIBED_TAG } from "@/lib/messaging/consent";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const addTagSchema = z.object({
  tag: z.string().trim().min(1, "Tag is required.").max(60, "Tag too long."),
});

/** Consent kill-switches — removing one re-opens a channel a customer opted out
 * of, so it takes a manager+ (mirrors the "requires human review to reverse"
 * intent of removeSystemTag). Matched case-insensitively. */
const CONSENT_TAGS = new Set([DO_NOT_CONTACT_TAG.toLowerCase(), EMAIL_UNSUBSCRIBED_TAG.toLowerCase()]);

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, addTagSchema);
    if (!parsed.ok) return parsed.response;
    const tag = parsed.data.tag;

    await addTag(customerKey, tag, user.id);
    await audit({ userId: user.id, action: "tag.add", entity: "customer", entityId: customerKey, detail: { tag } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const tag = new URL(req.url).searchParams.get("tag");
    if (!tag) return NextResponse.json({ error: "Tag is required." }, { status: 400 });
    if (CONSENT_TAGS.has(tag.trim().toLowerCase()) && !atLeastRole(user.role, "manager")) {
      return NextResponse.json({ error: "Only a manager or admin can lift a consent opt-out." }, { status: 403 });
    }

    await removeTag(customerKey, tag);
    await audit({ userId: user.id, action: "tag.remove", entity: "customer", entityId: customerKey, detail: { tag } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
