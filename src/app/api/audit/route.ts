import { NextResponse } from "next/server";
import { guardRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { runIntegrityChecks } from "@/lib/analytics/integrity-checks";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await guardRole(...ROLE_SETS.adminOnly);
  if (denied) return denied;
  const checks = await runIntegrityChecks();
  const passed = checks.filter((c) => c.ok).length;
  return NextResponse.json({ summary: { passed, failed: checks.length - passed, total: checks.length }, checks });
}
