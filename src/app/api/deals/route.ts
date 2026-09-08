import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { deals } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { isActiveUser } from "@/lib/auth/users";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { parseBody } from "@/lib/net/parse-body";
import { DEAL_STAGE_VALUES, isDealTerminal } from "@/lib/crm/constants";
import { listBoardDeals, money } from "@/lib/crm/deals";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  title: z.string().trim().min(1, "Deal title is required."),
  customerKey: z.string().nullish(),
  companyName: z.string().nullish(),
  stage: z.string().optional(),
  value: z.union([z.number(), z.string()]).nullish(),
  productsInterest: z.string().optional(),
  competitor: z.string().optional(),
  expectedCloseAt: z.string().nullish(),
  ownerId: z.number().nullish(),
});

export async function GET() {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("deals");
    if (off) return off;
    return NextResponse.json({ deals: await listBoardDeals() });
  } catch (err) {
    return handleApiError(err, { tag: "[deals] list failed:" });
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("deals");
    if (off) return off;

    const parsed = await parseBody(req, createSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const title = b.title.trim();

    // customerKey is nullable — standalone deals are allowed.
    const customerKey =
      typeof b.customerKey === "string" && b.customerKey.trim() ? b.customerKey.trim() : null;
    const stage = b.stage && DEAL_STAGE_VALUES.includes(b.stage) ? b.stage : "lead";
    const close = b.expectedCloseAt ? new Date(b.expectedCloseAt) : null;

    // A supplied owner must be a real, active user; otherwise default to the creator.
    const ownerId = b.ownerId && (await isActiveUser(Number(b.ownerId))) ? Number(b.ownerId) : user.id;

    const db = await getDb();
    const [created] = await db
      .insert(deals)
      .values({
        customerKey,
        companyName: typeof b.companyName === "string" && b.companyName.trim() ? b.companyName.trim() : null,
        title,
        stage,
        value: money(b.value),
        productsInterest: b.productsInterest?.trim() || null,
        competitor: b.competitor?.trim() || null,
        expectedCloseAt: close && !Number.isNaN(close.getTime()) ? close : null,
        ownerId,
        createdBy: user.id,
        closedAt: isDealTerminal(stage) ? new Date() : null,
      })
      .returning();

    await audit({
      userId: user.id,
      action: "deal.create",
      entity: "deal",
      entityId: created.id,
      detail: { customerKey, stage },
    });
    return NextResponse.json({ ok: true, id: created.id });
  } catch (err) {
    return handleApiError(err, { tag: "[deals] create failed:" });
  }
}
