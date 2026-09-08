import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { listComplaints, addComplaint } from "@/lib/crm/complaints";
import { COMPLAINT_CATEGORY_VALUES, COMPLAINT_SEVERITY_VALUES } from "@/lib/crm/constants";

export const dynamic = "force-dynamic";

const createComplaintSchema = z
  .object({
    body: z.unknown().optional(), // route coerces via String(b.body ?? "")
    category: z.string().optional(),
    severity: z.string().optional(),
    orderId: z.unknown().optional(), // number | string | null; route coerces via Number(...)
  })
  .passthrough();

export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const complaints = await listComplaints(customerKey);
    return NextResponse.json({ complaints });
  } catch (err) {
    return handleApiError(err, { tag: "[complaints] list failed:" });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, createComplaintSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const body = String(b.body ?? "").trim();
    if (!body) return NextResponse.json({ error: "Complaint body is required." }, { status: 400 });

    const category = b.category && COMPLAINT_CATEGORY_VALUES.includes(b.category) ? b.category : "other";
    const severity = b.severity && COMPLAINT_SEVERITY_VALUES.includes(b.severity) ? b.severity : "medium";
    const orderIdNum = b.orderId != null && b.orderId !== "" ? Number(b.orderId) : NaN;
    const orderId = Number.isInteger(orderIdNum) ? orderIdNum : null;

    const { id } = await addComplaint({ customerKey, orderId, category, severity, body, createdBy: user.id });

    await audit({
      userId: user.id,
      action: "complaint.create",
      entity: "complaint",
      entityId: id,
      detail: { customerKey, category, severity },
    });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err, { tag: "[complaints] create failed:" });
  }
}
