import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { consentRecord } from "@/lib/compliance/consent-record";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** The consent evidence for one contact: what we are allowed to send, what
 * evidences it, everything dated that changed it, and — explicitly — what this
 * system cannot show. Downloaded as JSON so it can be attached to a reply.
 *
 * Manager+ rather than admin-only (unlike the GDPR export): this contains no
 * more personal data than the contact page already shows, and the people who
 * answer "why did you email me" are the ones who need it. Producing it is
 * itself audited, because a consent record is evidence and who pulled it matters. */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const customerKey = decodeURIComponent((await params).key);
    const record = await consentRecord(customerKey);
    await audit({
      userId: user.id,
      action: "consent.record_export",
      entity: "customer",
      entityId: customerKey,
      detail: { events: record.timeline.length, hasOriginalOptIn: record.originalOptIn !== null },
    });
    return new NextResponse(JSON.stringify(record, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="consent-${customerKey}.json"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
