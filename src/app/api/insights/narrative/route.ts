import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { handleApiError } from "@/lib/net/api-error";
import { canSeeCommerce } from "@/lib/roles";
import { getRoleAccess } from "@/lib/settings";
import { computeStoreInsights, narrateInsights, type InsightNarrative } from "@/lib/analytics/insights-ai";
import { storeCurrency } from "@/lib/analytics/queries";
import type { PulseWindow } from "@/lib/analytics/pulse";
import { londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

// Narration is the only expensive part (one LLM call). Cache it per reporting
// period so repeated Overview loads — by any user — don't re-pay for it. This is
// a per-instance cache (fine for a small internal CRM); a persistent cache can
// come later. `?refresh=1` forces regeneration.
const TTL_MS = 30 * 60_000;
const cache = new Map<string, { at: number; value: InsightNarrative }>();

/** AI "what changed & why" narrative for the selected Overview period. */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const off = await guardPlugin("ai-insights");
    if (off) return off;
    // Commerce data (revenue/orders/refunds/brand) — same role gate the Overview
    // page enforces via requireCommerceUser; without it a commerce-blind role
    // (e.g. `crm`) could read this narrative directly.
    if (!canSeeCommerce(user.role, await getRoleAccess())) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const url = new URL(req.url);
    const refresh = url.searchParams.get("refresh") === "1";

    // London-midnight window edges — must mirror the Overview page exactly so
    // the narrative describes the same period the charts show.
    const now = Date.now();
    const win: PulseWindow = {
      from: londonDayStart(url.searchParams.get("from")) ?? new Date(now - 90 * 86_400_000),
      to: londonDayAfter(url.searchParams.get("to")) ?? new Date(now),
    };
    const key = `${win.from.toISOString()}|${win.to.toISOString()}`;

    const hit = cache.get(key);
    if (!refresh && hit && now - hit.at < TTL_MS) {
      return NextResponse.json({ narrative: hit.value, cached: true });
    }

    // Cache miss → an LLM call follows. Cap per user (varying from/to params or
    // ?refresh=1 otherwise bypass the cache and spend tokens unboundedly, audit #8).
    const limited = await aiRateLimit(user.id, "insights-narrative", 20);
    if (limited) return limited;

    const [data, currency] = await Promise.all([computeStoreInsights(win), storeCurrency()]);
    const narrative = await narrateInsights(data, currency);
    cache.set(key, { at: now, value: narrative });
    return NextResponse.json({ narrative, cached: false });
  } catch (err) {
    return handleApiError(err, { tag: "[api/insights/narrative] failed:" });
  }
}
