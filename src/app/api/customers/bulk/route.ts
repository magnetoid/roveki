import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { customerOwnership } from "@/db/schema";
import { requireUser, requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { addTag } from "@/lib/crm/tags";
import { isActiveUser } from "@/lib/auth/users";
import { audit } from "@/lib/audit";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

/**
 * Bulk tag / bulk owner-assign for a selection on the contacts list.
 *
 * ONE request and ONE audit row per operation, rather than the browser firing N
 * calls at the per-contact endpoints. Fifty parallel POSTs is fifty sessions,
 * fifty role checks and fifty audit rows describing one human action, and the
 * partial failure of any of them leaves a selection half-applied with nothing to
 * read back. The audit detail carries the count and the keys so the action is
 * still reversible by hand.
 *
 * The role check is re-made here, not merely mirrored from the UI: the bulk bar
 * hides "Assign owner" from a support seat, and this refuses it.
 *
 * Note what is NOT here: no segment membership (POST /api/segments/[id]/members
 * already takes `{ keys }`) and no Omnisend push. There is no per-contact push
 * path in this app and building one would be a consent-shaped write into a
 * pull-only integration — the bar routes that through a manual segment and the
 * existing, write-flag-gated segment push instead.
 */

/** A single bar action can touch at most a page of contacts plus headroom. */
const MAX_KEYS = 500;

const schema = z.object({
  action: z.enum(["tag", "owner"]),
  keys: z.array(z.string().trim().min(1)).min(1, "Select at least one contact.").max(MAX_KEYS, `Select at most ${MAX_KEYS} contacts at a time.`),
  tag: z.string().trim().min(1).max(60).optional(),
  /** number = assign, null = clear the owner. */
  assignedUserId: z.number().int().positive().nullable().optional(),
});

export async function POST(req: Request) {
  try {
    const body = await parseBody(req, schema);
    if (!body.ok) return body.response;
    const { action, keys } = body.data;
    // De-duplicate before doing any work: the same key twice is one contact.
    const unique = [...new Set(keys)];

    if (action === "tag") {
      const user = await requireUser();
      const tag = body.data.tag?.trim();
      if (!tag) return NextResponse.json({ error: "Tag is required." }, { status: 400 });
      for (const key of unique) await addTag(key, tag, user.id);
      await audit({
        userId: user.id,
        action: "tag.bulk_add",
        entity: "customer",
        detail: { tag, count: unique.length, keys: unique },
      });
      return NextResponse.json({ ok: true, count: unique.length });
    }

    // Owner assignment is a sales+ action everywhere else in the app (the
    // per-contact route, the contact 360), and stays one here.
    const user = await requireRole(...ROLE_SETS.salesUp);
    const assignedUserId = body.data.assignedUserId ?? null;
    if (assignedUserId != null && !(await isActiveUser(assignedUserId))) {
      return NextResponse.json({ error: "That user is not an active account." }, { status: 400 });
    }
    const db = await getDb();
    const now = new Date();
    await db
      .insert(customerOwnership)
      .values(unique.map((customerKey) => ({ customerKey, assignedUserId, updatedBy: user.id, updatedAt: now })))
      .onConflictDoUpdate({
        target: customerOwnership.customerKey,
        set: { assignedUserId, updatedBy: user.id, updatedAt: now },
      });
    await audit({
      userId: user.id,
      action: "customer.bulk_assign",
      entity: "customer",
      detail: { assignedUserId, count: unique.length, keys: unique },
    });
    return NextResponse.json({ ok: true, count: unique.length });
  } catch (err) {
    return handleApiError(err, { tag: "[customers/bulk] failed:" });
  }
}
