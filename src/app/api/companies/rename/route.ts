import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { renameCompany } from "@/lib/crm/dedup";
import { audit } from "@/lib/audit";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

const renameSchema = z
  .object({
    from: z.unknown().optional(), // route coerces via String(b.from ?? "")
    to: z.unknown().optional(),
  })
  .passthrough();

/** Normalize duplicate company spellings: move every contact on `from` to the
 * canonical `to` name. Manager+ (same bar as the contact-merge tooling). */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const off = await guardPlugin("companies");
    if (off) return off;
    if (!atLeastRole(user.role, "manager")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    const parsed = await parseBody(req, renameSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const from = String(b.from ?? "").trim();
    const to = String(b.to ?? "").trim();
    if (!from || !to) return NextResponse.json({ error: "from and to are required" }, { status: 400 });
    if (from === to) return NextResponse.json({ error: "Pick two different spellings." }, { status: 400 });

    const updated = await renameCompany(from, to, user.id);
    await audit({ userId: user.id, action: "company.rename", entity: "company", entityId: to, detail: { from, updated } });
    return NextResponse.json({ ok: true, updated });
  } catch (err) {
    return handleApiError(err, { tag: "[api/companies/rename] failed:" });
  }
}
