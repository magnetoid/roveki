import { NextResponse } from "next/server";
import { recomputeAndMaterialize } from "@/lib/pipeline";
import { guardRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

export async function POST() {
  const denied = await guardRole(...ROLE_SETS.managerUp);
  if (denied) return denied;
  try {
    // Recompute metrics AND re-materialize segments — never leave segments stale.
    const { recompute } = await recomputeAndMaterialize("manual");
    return NextResponse.json(recompute, { status: recompute.status === "error" ? 500 : 200 });
  } catch (err) {
    return handleApiError(err, { tag: "[recompute] POST failed:" });
  }
}
