import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { guardPlugin } from "@/lib/plugins";
import { handleApiError } from "@/lib/net/api-error";
import { liveSnapshot } from "@/lib/crm/live-context";

export const dynamic = "force-dynamic";

/**
 * The Live board's poll (every 10s per open tab). Returns the SAME snapshot the
 * /live route server-rendered — presence joined to the CRM context that decides
 * who is worth acting on — so the client island only ever swaps one finished
 * board for another.
 *
 * What it deliberately does NOT return: the raw presence key (which embeds the
 * anonymous visitor id) or the visitor's email. The redesign widened the
 * COMMERCIAL context on this payload — reorder status, open deal, open chat —
 * and narrowed the identifying one: anonymous visitors now leave the server as
 * page counts only, never as one row each with an id attached.
 *
 * Role: `requireUser()`, matching the page's own `requirePageUser()` gate. The
 * enrichment adds CRM context every seat can already read on /contacts and no
 * store or revenue figure, so tightening to ROLE_SETS.supportUp would only lock
 * the commerce-blind `crm` role out of a page it is allowed to open.
 */
export async function GET() {
  try {
    await requireUser();
    const off = await guardPlugin("tracking");
    if (off) return off;
    return NextResponse.json(await liveSnapshot());
  } catch (err) {
    return handleApiError(err, { tag: "[api/presence] failed:" });
  }
}
