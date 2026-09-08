import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { gdprExport, gdprDelete } from "@/lib/compliance/gdpr";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const customerKey = decodeURIComponent((await params).key);
    const data = await gdprExport(customerKey);
    await audit({ userId: user.id, action: "data.export", entity: "customer", entityId: customerKey, detail: { gdpr: true } });
    return new NextResponse(JSON.stringify(data, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="gdpr-${customerKey}.json"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const customerKey = decodeURIComponent((await params).key);
    const deleted = await gdprDelete(customerKey, { erasedByUserId: user.id });
    await audit({ userId: user.id, action: "customer.gdpr_delete", entity: "customer", entityId: customerKey, detail: deleted });
    return NextResponse.json({ ok: true, deleted });
  } catch (err) {
    return handleApiError(err);
  }
}
