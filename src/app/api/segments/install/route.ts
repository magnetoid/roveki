import { NextResponse } from "next/server";
import { installTemplates, materializeAll } from "@/lib/segments/service";
import { guardRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

export async function POST() {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  try {
    const installed = await installTemplates(5);
    const materialized = await materializeAll();
    return NextResponse.json({ ...installed, ...materialized });
  } catch (err) {
    return handleApiError(err, { tag: "[segments/install] POST failed:" });
  }
}
