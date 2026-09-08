import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { buildVersion } from "@/lib/changelog";

export const dynamic = "force-dynamic";

/** The currently-deployed build string ("v0.4.20 · a1b2c3d"). Polled by the
 * UpdateNotifier so a long-lived tab learns when a newer version has shipped —
 * after a deploy this route is served by the NEW build, so a mismatch against
 * the tab's boot version means "update available". */
export async function GET() {
  try {
    await requireUser();
    return NextResponse.json({ build: buildVersion() }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return handleApiError(err, { tag: "[version] failed:" });
  }
}
