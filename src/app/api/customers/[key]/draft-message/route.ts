import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { getCustomerProfile } from "@/lib/crm/customer-profile";
import { listTags } from "@/lib/crm/tags";
import { aiConfigured, draftMessage } from "@/lib/crm/ai-summary";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { parseBody } from "@/lib/net/parse-body";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const draftMessageSchema = z
  .object({
    channel: z.unknown().optional(), // route coerces via String(b.channel ?? "sms")
    intent: z.unknown().optional(), // route coerces via String(b.intent)
  })
  .passthrough();

// AI-draft an outbound message for a channel, grounded in the customer's profile.
export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireUser();
    if (!(await aiConfigured())) {
      return NextResponse.json(
        { error: "AI isn't configured. Add a provider in Settings → AI APIs." },
        { status: 503 },
      );
    }
    const limited = await aiRateLimit(user.id, "draft-message");
    if (limited) return limited;
    const customerKey = decodeURIComponent((await params).key);
    const parsed = await parseBody(req, draftMessageSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const channel = String(b.channel ?? "sms");
    const intent = b.intent ? String(b.intent) : undefined;

    const [profile, tags] = await Promise.all([getCustomerProfile(customerKey), listTags(customerKey)]);
    if (!profile) return NextResponse.json({ error: "not found" }, { status: 404 });

    const text = await draftMessage(profile, { channel, tags, intent });
    return NextResponse.json({ ok: true, text });
  } catch (err) {
    return handleApiError(err, { tag: "[draft-message] failed:" });
  }
}
