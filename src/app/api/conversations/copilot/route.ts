import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { personalMailboxViewer } from "@/lib/email/accounts";
import { aiConfigured } from "@/lib/crm/ai-summary";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { conversationCopilot, type CopilotSelection } from "@/lib/agent/conversation-copilot";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const KINDS = ["customer", "unknown", "chat"] as const;

// Laxness mirror of the old cast — every field flows into the route's own
// KINDS allowlist / nullish fallbacks; nothing is tightened at parse time.
const copilotSchema = z
  .object({
    kind: z.custom<string>().optional(), // route allowlists against KINDS itself
    customerKey: z.custom<string | null>().optional(),
    channel: z.custom<string>().optional(),
    sender: z.custom<string>().optional(),
    sessionId: z.custom<number>().optional(),
  })
  .passthrough();

/** AI copilot for one conversation: summary + sentiment + next action + a draft
 * reply. Read-only (the draft is edited/sent by a human). 503 when AI is off. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    if (!(await aiConfigured())) {
      return NextResponse.json({ error: "AI isn't configured. Add a provider in Settings → AI APIs." }, { status: 503 });
    }
    const limited = await aiRateLimit(user.id, "copilot");
    if (limited) return limited;
    const parsed = await parseBody(req, copilotSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const kind = KINDS.includes(b.kind as (typeof KINDS)[number]) ? (b.kind as CopilotSelection["kind"]) : null;
    if (!kind) return NextResponse.json({ error: "kind is required" }, { status: 400 });

    const sel: CopilotSelection = {
      kind,
      customerKey: b.customerKey ?? null,
      channel: b.channel,
      sender: b.sender,
      sessionId: b.sessionId,
    };
    const result = await conversationCopilot(personalMailboxViewer(user), sel);
    if (!result) return NextResponse.json({ error: "No messages to analyse yet." }, { status: 400 });

    await audit({
      userId: user.id,
      action: "conversation.copilot",
      entity: "conversation",
      entityId: `${kind}:${b.customerKey ?? b.sender ?? b.sessionId ?? ""}`,
      detail: { model: result.model, sentiment: result.sentiment },
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err, { tag: "[api/conversations/copilot] failed:", message: "The copilot couldn't analyse this conversation. Try again." });
  }
}
