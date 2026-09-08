import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { placeCall, listCalls, refreshPendingTranscripts, hasActiveCalls, CallError } from "@/lib/calls/calls";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const placeCallSchema = z
  .object({
    customerKey: z.custom<string | null>().optional(),
    clientNumber: z.custom<string>().optional(), // route hand-validates ?.trim() below
    operatorNumber: z.custom<string>().optional(),
  })
  .passthrough();

/** List calls (q searches transcripts, numbers and customer names). Also
 * opportunistically polls pending transcripts in case a webhook was missed. */
export async function GET(req: Request) {
  try {
    await requireRole(...ROLE_SETS.supportUp);
    const off = await guardPlugin("calls");
    if (off) return off;
    const sp = new URL(req.url).searchParams;
    await refreshPendingTranscripts().catch(() => {});
    const [items, active] = await Promise.all([
      listCalls({ q: sp.get("q") ?? undefined, customerKey: sp.get("customerKey") ?? undefined }),
      hasActiveCalls(),
    ]);
    return NextResponse.json({ calls: items, active });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Place a call: rings the operator's phone first, then bridges the client. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.supportUp);
    const off = await guardPlugin("calls");
    if (off) return off;
    const parsed = await parseBody(req, placeCallSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (!b.clientNumber?.trim() || !b.operatorNumber?.trim()) {
      return NextResponse.json({ error: "Both the client number and your own number are required." }, { status: 400 });
    }
    const call = await placeCall(
      { customerKey: b.customerKey ?? null, clientNumber: b.clientNumber, operatorNumber: b.operatorNumber },
      user.id,
    );
    await audit({
      userId: user.id,
      action: "call.place",
      entity: "call",
      entityId: call.id,
      detail: { customerKey: call.customerKey, clientNumber: call.clientNumber },
    });
    return NextResponse.json({ ok: true, call });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = err instanceof CallError ? err.status : typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    console.error("[calls] place failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
