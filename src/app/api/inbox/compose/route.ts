import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, AuthError } from "@/lib/session";
import { parseBody } from "@/lib/net/parse-body";
import { getCustomerProfile } from "@/lib/crm/customer-profile";
import { aiConfigured, draftMessage, transformMessage } from "@/lib/crm/ai-summary";
import { aiRateLimit } from "@/lib/net/ai-rate";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TONES: Record<string, string> = {
  friendly: "Rewrite this message in a warmer, friendlier and more personable tone.",
  formal: "Rewrite this message in a more formal, professional tone.",
  concise: "Rewrite this message to be clearer and more concise.",
  persuasive: "Rewrite this message to be more persuasive and commercially compelling.",
  apologetic: "Rewrite this message with a more understanding, apologetic tone.",
};

// Pure laxness mirror of the old cast — no runtime checks; the route's own
// fallbacks/400s keep behaving exactly as before.
const composeSchema = z
  .object({
    mode: z.custom<string>().optional(),
    text: z.custom<string>().optional(),
    customerKey: z.custom<string>().optional(),
    channel: z.custom<string>().optional(),
    intent: z.custom<string>().optional(),
    tone: z.custom<string>().optional(),
    language: z.custom<string>().optional(),
  })
  .passthrough();

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    // Graceful-off + ceiling, like every other AI route.
    if (!(await aiConfigured())) {
      return NextResponse.json({ error: "AI isn't configured. Add a provider in Settings → AI APIs." }, { status: 503 });
    }
    const limited = await aiRateLimit(user.id, "inbox-compose");
    if (limited) return limited;
    const parsed = await parseBody(req, composeSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const channel = b.channel || "email";
    const mode = b.mode ?? "rewrite";
    const text = (b.text ?? "").trim();

    if (mode === "draft") {
      const customerKey = b.customerKey?.trim();
      if (!customerKey) return NextResponse.json({ error: "Pick a recipient to draft for." }, { status: 400 });
      const profile = await getCustomerProfile(customerKey);
      if (!profile) return NextResponse.json({ error: "Unknown customer" }, { status: 404 });
      const intent = b.intent?.trim() || "Write a warm, helpful message to this customer.";
      return NextResponse.json({ text: await draftMessage(profile, { channel, tags: [], intent }) });
    }

    if (!text) return NextResponse.json({ error: "Nothing to revise yet." }, { status: 400 });
    let instruction: string;
    if (mode === "tone") instruction = TONES[b.tone ?? "friendly"] ?? TONES.friendly;
    else if (mode === "shorten") instruction = "Make this message shorter and punchier while keeping the key points.";
    else if (mode === "expand") instruction = "Expand this message with a little more warmth and helpful detail, staying on topic.";
    else if (mode === "translate")
      instruction = `Translate this message into ${b.language || "Spanish"}, preserving tone, meaning and any names or product names.`;
    else if (mode === "subject")
      instruction = "Write a short, specific email subject line (max 9 words) summarising this message. Respond with ONLY the subject line — no quotes, no 'Subject:' prefix.";
    else instruction = "Rewrite this message to be clearer, well-written and professional.";

    return NextResponse.json({ text: await transformMessage({ text, instruction, channel }) });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status: 502 });
  }
}
