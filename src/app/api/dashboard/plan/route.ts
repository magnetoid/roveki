import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { planMyDay } from "@/lib/calendar/day-plan";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Generate the logged-in user's AI day plan from their CRM data. */
export async function POST() {
  try {
    const user = await requireUser();
    // Per-user cap on this LLM call — every other AI route is rate-limited; this
    // one was unbounded gateway/token spend from any authenticated user (audit #8).
    const limited = await aiRateLimit(user.id, "plan-my-day", 20);
    if (limited) return limited;
    const seeAll = user.role === "admin" || user.role === "manager";
    const result = await planMyDay(user.id, { seeAll, userName: user.name ?? undefined });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err, { tag: "[dashboard/plan] POST failed:" });
  }
}
