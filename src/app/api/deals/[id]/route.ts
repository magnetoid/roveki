import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { deals } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { money } from "@/lib/crm/deals";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { isActiveUser } from "@/lib/auth/users";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { mayActOnDeal } from "@/lib/crm/deal-access";
import { notifySafe } from "@/lib/messaging/notify";
import { DEAL_STAGE_VALUES, isDealTerminal } from "@/lib/crm/constants";

export const dynamic = "force-dynamic";

const patchDealSchema = z.object({
  stage: z.string().optional(),
  title: z.string().optional(),
  value: z.union([z.number(), z.string()]).nullish(),
  customerKey: z.string().nullish(),
  companyName: z.string().nullish(),
  productsInterest: z.string().optional(),
  competitor: z.string().optional(),
  expectedCloseAt: z.string().nullish(),
  reasonLost: z.string().optional(),
  ownerId: z.number().nullish(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("deals");
    if (off) return off;
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    const parsed = await parseBody(req, patchDealSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (b.stage && DEAL_STAGE_VALUES.includes(b.stage)) {
      set.stage = b.stage;
      set.closedAt = isDealTerminal(b.stage) ? new Date() : null;
    }
    if (b.title !== undefined && b.title.trim()) set.title = b.title.trim();
    if (b.customerKey !== undefined)
      set.customerKey = typeof b.customerKey === "string" && b.customerKey.trim() ? b.customerKey.trim() : null;
    if (b.companyName !== undefined)
      set.companyName = typeof b.companyName === "string" && b.companyName.trim() ? b.companyName.trim() : null;
    // money() normalizes "£1,250.50" and nulls junk — the inline String(b.value)
    // this replaces let "abc" through to the numeric column and 500'd the PATCH.
    if (b.value !== undefined) set.value = money(b.value);
    if (b.productsInterest !== undefined) set.productsInterest = b.productsInterest.trim() || null;
    if (b.competitor !== undefined) set.competitor = b.competitor.trim() || null;
    if (b.reasonLost !== undefined) set.reasonLost = b.reasonLost.trim() || null;
    if (b.expectedCloseAt !== undefined) {
      const d = b.expectedCloseAt ? new Date(b.expectedCloseAt) : null;
      set.expectedCloseAt = d && !Number.isNaN(d.getTime()) ? d : null;
    }
    if (b.ownerId !== undefined) {
      // Reassign only to a real, active user; clearing (null) is always allowed.
      if (b.ownerId && !(await isActiveUser(Number(b.ownerId)))) {
        return NextResponse.json({ error: "Owner must be an active user." }, { status: 400 });
      }
      set.ownerId = b.ownerId ? Number(b.ownerId) : null;
    }

    const db = await getDb();
    const [before] = await db
      .select({ stage: deals.stage, createdBy: deals.createdBy, ownerId: deals.ownerId })
      .from(deals)
      .where(eq(deals.id, id))
      .limit(1);
    if (!before) return NextResponse.json({ error: "not found" }, { status: 404 });
    // Ownership guard: a sales rep may only edit deals they own or created —
    // otherwise any rep could walk deal ids and reassign or retitle another
    // rep's deal. Admins and managers may edit any deal.
    //
    // Delegated rather than restated. This was the ORIGINAL copy of the rule,
    // written out here in full, and copying it is exactly how the invoice routes
    // and the payment-link route each ended up without it. One definition, in
    // deal-access.ts, and a directory walk that fails the build for any deal
    // route that doesn't call it.
    if (!mayActOnDeal(user, before)) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const [updated] = await db.update(deals).set(set).where(eq(deals.id, id)).returning();
    if (!updated) return NextResponse.json({ error: "not found" }, { status: 404 });

    await audit({ userId: user.id, action: "deal.update", entity: "deal", entityId: id, detail: set });

    // Stage moved: tell the deal owner — unless the owner moved it. Never break the update.
    if (set.stage && before && before.stage !== updated.stage && updated.ownerId && updated.ownerId !== user.id) {
      await notifySafe([updated.ownerId], {
        type: "deal_stage",
        title: `Deal moved to ${updated.stage.replace(/_/g, " ")}: ${updated.title}`,
        body: `${user.name?.trim() || user.email} moved this deal from ${before.stage.replace(/_/g, " ")}.`,
        href: "/deals",
        // Deal titles routinely carry the customer's or company's name, and the
        // href points at the board rather than the person.
        about: updated.customerKey ?? null,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[deals] update failed:" });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Same roles + ownership rule as PATCH: pipeline roles only, and a sales rep
    // may only delete deals they own or created; managers/admins may delete any.
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("deals");
    if (off) return off;
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    const db = await getDb();
    const [d] = await db.select().from(deals).where(eq(deals.id, id)).limit(1);
    if (!d) return NextResponse.json({ error: "not found" }, { status: 404 });
    // Same one definition as PATCH — deleting someone else's deal is the most
    // destructive thing on this route, so it must not depend on two copies of
    // the rule agreeing with each other.
    if (!mayActOnDeal(user, d)) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    await db.delete(deals).where(eq(deals.id, id));
    await audit({ userId: user.id, action: "deal.delete", entity: "deal", entityId: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
