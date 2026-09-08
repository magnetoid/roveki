import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getMfaPolicy, setMfaPolicy, type MfaPolicy } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const POLICIES: MfaPolicy[] = ["off", "optional", "required"];

const mfaPolicySchema = z
  .object({
    policy: z.custom<string>().optional(), // route allow-lists against POLICIES itself
  })
  .passthrough();

/** Set the workspace two-factor policy. Super-admin only; audited. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, mfaPolicySchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (!POLICIES.includes(b.policy as MfaPolicy)) {
      return NextResponse.json({ error: "bad policy" }, { status: 400 });
    }
    const policy = b.policy as MfaPolicy;
    await setMfaPolicy(policy);
    await audit({ userId: user.id, action: "admin.mfa_policy.set", entity: "settings", entityId: "mfaPolicy", detail: { policy } });
    return NextResponse.json({ ok: true, policy });
  } catch (err) {
    return handleApiError(err, { tag: "[admin/mfa-policy] failed:" });
  }
}

export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json({ policy: await getMfaPolicy() });
  } catch (err) {
    return handleApiError(err);
  }
}
