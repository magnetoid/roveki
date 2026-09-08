import { NextResponse } from "next/server";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { listIncomingNumbers } from "@/lib/twilio/voice";

export const dynamic = "force-dynamic";

/** Admin-only read-only list of the account's Twilio phone numbers, for Settings → Twilio. */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json({ numbers: await listIncomingNumbers() });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
