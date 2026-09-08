import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { getCustomerProfile } from "@/lib/crm/customer-profile";
import { listTags } from "@/lib/crm/tags";
import { aiConfigured, generateSummary } from "@/lib/crm/ai-summary";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    if (!(await aiConfigured())) {
      return NextResponse.json(
        { error: "AI summaries aren't configured. Add an Anthropic key in Settings → AI APIs." },
        { status: 503 },
      );
    }
    const limited = await aiRateLimit(user.id, "summary", 20);
    if (limited) return limited;
    const customerKey = decodeURIComponent((await params).key);
    const [profile, tags] = await Promise.all([getCustomerProfile(customerKey), listTags(customerKey)]);
    if (!profile) return NextResponse.json({ error: "not found" }, { status: 404 });

    const result = await generateSummary(profile, { tags, userId: user.id });
    await audit({ userId: user.id, action: "ai_summary.generate", entity: "customer", entityId: customerKey });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err, { tag: "[ai-summary] failed:" });
  }
}
