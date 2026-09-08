import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getWhiteLabelDomain, setWhiteLabelDomain, publicAppUrl, publicBaseUrl } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const domainSchema = z
  .object({ domain: z.unknown().optional() }) // route typeof-checks itself
  .passthrough();

/** Current white-label domain + the default it falls back to. Super-admin only. */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    const [domain, effective] = await Promise.all([getWhiteLabelDomain(), publicBaseUrl()]);
    return NextResponse.json({ domain, fallback: publicAppUrl(), effective });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Set or clear ("") the white-label domain. Super-admin only; audited. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, domainSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const domain = typeof b.domain === "string" ? b.domain : "";
    await setWhiteLabelDomain(domain); // throws a user-facing message on an invalid URL
    await audit({
      userId: user.id,
      action: "admin.white_label_domain.set",
      entity: "settings",
      entityId: "whiteLabelDomain",
      detail: { domain: domain.trim() || null },
    });
    return NextResponse.json({ ok: true, effective: await publicBaseUrl() });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status: 400 });
  }
}
