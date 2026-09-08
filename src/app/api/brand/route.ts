import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getBrandProfile, saveBrandProfile, type BrandProfile } from "@/lib/brand";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Whole-body cast (saveBrandProfile picks/normalises fields); mirror it as-is.
const brandSchema = z.custom<Partial<BrandProfile>>();

export async function GET() {
  try {
    await requireRole(...ROLE_SETS.managerUp);
    return NextResponse.json({ brand: await getBrandProfile() });
  } catch (err) {
    return handleApiError(err, { tag: "[brand] read failed:" });
  }
}

export async function PUT(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const parsed = await parseBody(req, brandSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const brand = await saveBrandProfile(body);
    await audit({ userId: user.id, action: "brand.update", entity: "settings", detail: { fields: Object.keys(body) } });
    return NextResponse.json({ ok: true, brand });
  } catch (err) {
    return handleApiError(err, { tag: "[brand] save failed:" });
  }
}
