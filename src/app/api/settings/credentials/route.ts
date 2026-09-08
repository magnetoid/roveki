import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { saveCredentials, credentialsStatus, type Credentials } from "@/lib/settings";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Exact permissive twin of the old cast — saveCredentials filters/cleans each
// known field itself and ignores everything else.
const credentialsSchema = z.custom<Partial<Record<keyof Credentials, string>>>();

export async function GET() {
  try {
    // Integration status exposes which secrets are set + their last-4 — admin only.
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json({ status: await credentialsStatus() });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, credentialsSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    await saveCredentials(body);
    // Audit which credential fields changed — never the values.
    await audit({
      userId: user.id,
      action: "settings.credentials.update",
      entity: "settings",
      entityId: "credentials",
      detail: { fields: Object.keys(body) },
    });
    return NextResponse.json({ status: await credentialsStatus() });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/credentials] save failed:", message: "save failed" });
  }
}
