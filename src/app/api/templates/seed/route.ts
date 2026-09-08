import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { seedDefaultTemplates } from "@/lib/messaging/templates-store";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Restore the built-in default templates (idempotent — adds only the ones
 * whose name is missing). Manager+ only. */
export async function POST() {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const { inserted } = await seedDefaultTemplates(user.id);
    await audit({ userId: user.id, action: "template.seed", entity: "template", detail: { inserted } });
    return NextResponse.json({ ok: true, inserted });
  } catch (err) {
    return handleApiError(err);
  }
}
