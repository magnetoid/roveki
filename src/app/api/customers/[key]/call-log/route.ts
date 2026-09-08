import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { logManualCall, CallLogError } from "@/lib/calls/call-log";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

const callLogSchema = z
  .object({
    outcome: z.unknown().optional(), // route coerces via String(b.outcome ?? "")
    note: z.string().nullable().optional(),
    direction: z.unknown().optional(), // "out" | "in"; route checks === "in"
    followUpAt: z.string().nullable().optional(),
    contactName: z.string().nullable().optional(),
    contactPhone: z.string().nullable().optional(),
  })
  .passthrough();

/** Log a call against a contact — a channel='call' message with an outcome, plus
 * an optional follow-up task. Any authenticated staff member; audited. */
export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, callLogSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const result = await logManualCall(
      {
        customerKey,
        outcome: String(b.outcome ?? ""),
        note: b.note ?? null,
        direction: b.direction === "in" ? "in" : "out",
        followUpAt: b.followUpAt ?? null,
        contactName: b.contactName ?? null,
        contactPhone: b.contactPhone ?? null,
      },
      user.id,
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof CallLogError) return NextResponse.json({ error: err.message }, { status: err.status });
    return handleApiError(err, { tag: "[call-log] failed:" });
  }
}
