import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { customerOwnership } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

const assignOwnerSchema = z
  .object({ assignedUserId: z.unknown().optional() }) // number | null; route coerces via Number(...)
  .passthrough();

export async function POST(
  req: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, assignOwnerSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const assignedUserId =
      body.assignedUserId == null ? null : Number(body.assignedUserId) || null;

    const db = await getDb();
    await db
      .insert(customerOwnership)
      .values({ customerKey, assignedUserId, updatedBy: user.id, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: customerOwnership.customerKey,
        set: { assignedUserId, updatedBy: user.id, updatedAt: new Date() },
      });

    await audit({
      userId: user.id,
      action: "customer.assign",
      entity: "customer",
      entityId: customerKey,
      detail: { assignedUserId },
    });
    return NextResponse.json({ ok: true, assignedUserId });
  } catch (err) {
    return handleApiError(err, { tag: "[owner] failed:" });
  }
}
