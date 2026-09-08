import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { deals } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { isActiveUser } from "@/lib/auth/users";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { DEAL_STAGE_VALUES, isDealTerminal } from "@/lib/crm/constants";
import { money } from "@/lib/crm/deals";

export const dynamic = "force-dynamic";

const createDealSchema = z
  .object({
    title: z.unknown().optional(), // route coerces via String(b.title ?? "")
    stage: z.string().optional(),
    value: z.unknown().optional(), // number | string; money() takes unknown
    productsInterest: z.string().optional(),
    competitor: z.string().optional(),
    expectedCloseAt: z.string().nullable().optional(),
    ownerId: z.unknown().optional(), // number | null; route coerces via Number(...)
  })
  .passthrough();

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    // salesUp, matching POST /api/deals. This route was missed by the role-set
    // normalization that converted its siblings (samples, training, owner and
    // profile in this same directory are all salesUp), so a `support` seat —
    // refused by /deals, /pipeline, /api/deals and deliberately withheld deal
    // titles by ⌘K — could create a deal here that it could then neither see,
    // edit nor delete anywhere in the app.
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("deals");
    if (off) return off;
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, createDealSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const title = String(b.title ?? "").trim();
    if (!title) return NextResponse.json({ error: "Deal title is required." }, { status: 400 });
    const stage = b.stage && DEAL_STAGE_VALUES.includes(b.stage) ? b.stage : "lead";
    const close = b.expectedCloseAt ? new Date(b.expectedCloseAt) : null;

    // A supplied owner must be a real, active user; otherwise default to the
    // creator — same rule as POST /api/deals. `ownerId` is z.unknown() on a
    // passthrough object and deals.ownerId has no foreign key, so the bare
    // Number() here accepted a deactivated or nonexistent user id, and a
    // non-numeric one put NaN into an integer column and 500'd the request.
    const ownerId = b.ownerId && (await isActiveUser(Number(b.ownerId))) ? Number(b.ownerId) : user.id;

    const db = await getDb();
    const [created] = await db
      .insert(deals)
      .values({
        customerKey,
        title,
        stage,
        value: money(b.value),
        productsInterest: b.productsInterest?.trim() || null,
        competitor: b.competitor?.trim() || null,
        expectedCloseAt: close && !Number.isNaN(close.getTime()) ? close : null,
        ownerId,
        createdBy: user.id,
        // Creating a deal directly at a terminal stage must stamp its close
        // date, exactly as POST /api/deals does — otherwise a deal born
        // 'converted'/'lost' here keeps closedAt null and never appears in any
        // "closed in this period" figure.
        closedAt: isDealTerminal(stage) ? new Date() : null,
      })
      .returning();

    await audit({ userId: user.id, action: "deal.create", entity: "deal", entityId: created.id, detail: { customerKey, stage } });
    return NextResponse.json({ ok: true, id: created.id });
  } catch (err) {
    return handleApiError(err, { tag: "[deals] create failed:" });
  }
}
