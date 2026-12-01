/**
 * Conversation copilot — a single AI pass over a message thread that returns a
 * short summary, the customer's sentiment, a suggested next best action, the
 * best channel to reply on, and a ready-to-edit draft reply.
 *
 * Read + approve-to-write (charter): the draft is never sent — it is handed to
 * the composer for a human to edit and send. This module only reads.
 */
import { aiComplete, extractJson } from "@/lib/crm/ai-summary";
import { brandContext } from "@/lib/brand";
import { isStoreOn } from "@/lib/plugins";
import { getConversationThread, getConversationContext, type ThreadMessage } from "@/lib/messaging/inbox";
import { OUTBOUND_CHANNELS } from "@/lib/channels";
import { htmlToText } from "@/lib/html";
import type { MailboxViewer } from "@/lib/email/accounts";

export type Sentiment = "positive" | "neutral" | "negative";

export interface CopilotResult {
  summary: string;
  sentiment: Sentiment;
  nextAction: string;
  /** Best channel to reply on (one of the reachable outbound channels). */
  suggestedChannel: string;
  /** Plain-text draft reply for the composer. */
  draftReply: string;
  model: string;
}

export interface CopilotSelection {
  kind: "customer" | "unknown" | "chat";
  customerKey?: string | null;
  channel?: string;
  sender?: string;
  sessionId?: number;
}

const SENTIMENTS: Sentiment[] = ["positive", "neutral", "negative"];

/** Render the last N messages as a compact transcript for the prompt. */
function transcript(thread: ThreadMessage[], limit = 24): string {
  return thread
    .slice(-limit)
    .map((m) => {
      const who = m.direction === "out" ? `Us${m.userName ? ` (${m.userName})` : ""}` : "Customer";
      const text = (m.body || "").trim() || (m.html ? htmlToText(m.html) : "");
      const subj = m.subject ? `[${m.subject}] ` : "";
      return `${who} · ${m.channel}: ${subj}${text.slice(0, 800)}`;
    })
    .join("\n");
}

const SYSTEM = [
  "You are a CRM inbox copilot for a B2B sales team.",
  "You read a customer conversation and help the rep reply well.",
  "Be concise, practical and specific to what the customer actually said.",
  "Never invent facts, orders, prices or promises that aren't supported by the thread or the customer context.",
].join(" ");

/** Run the copilot over one conversation. Returns null when the thread is empty
 * (nothing to reason about). Throws only on an AI/backend failure. */
export async function conversationCopilot(
  viewer: MailboxViewer,
  sel: CopilotSelection,
): Promise<CopilotResult | null> {
  const thread = await getConversationThread(viewer, sel);
  if (thread.length === 0) return null;

  const storeOn = await isStoreOn();
  const context = sel.customerKey ? await getConversationContext(sel.customerKey) : null;

  // Which channels can we actually reply on? Prefer what the customer used +
  // what the CRM says they're reachable on. Falls back to email.
  const reach = new Set<string>();
  for (const m of thread) if (OUTBOUND_CHANNELS.includes(m.channel as (typeof OUTBOUND_CHANNELS)[number])) reach.add(m.channel);
  if (context?.email) reach.add("email");
  if (context?.phone) {
    reach.add("sms");
    reach.add("whatsapp");
  }
  const channels = OUTBOUND_CHANNELS.filter((c) => reach.has(c));
  const reachable = channels.length ? channels : ["email"];

  const ctxLines = context
    ? [
        `Name: ${context.name}`,
        context.company ? `Company: ${context.company}` : "",
        storeOn && context.lifecycleStage ? `Lifecycle: ${context.lifecycleStage}` : "",
        storeOn && context.healthStatus ? `Health: ${context.healthStatus}` : "",
        storeOn && context.totalSpent ? `Lifetime spend: ${context.totalSpent}` : "",
        storeOn && context.paidOrders != null ? `Paid orders: ${context.paidOrders}` : "",
        storeOn && context.reorderStatus ? `Reorder status: ${context.reorderStatus}` : "",
        context.tags?.length ? `Tags: ${context.tags.join(", ")}` : "",
      ].filter(Boolean).join("\n")
    : "Unknown / not yet a saved contact.";

  const brand = await brandContext();

  const prompt = [
    "CUSTOMER CONTEXT:",
    ctxLines,
    "",
    "CONVERSATION (oldest to newest):",
    transcript(thread),
    "",
    `CHANNELS WE CAN REPLY ON: ${reachable.join(", ")}.`,
    "",
    "Return ONLY a JSON object with these exact keys:",
    `{`,
    `  "summary": "2-3 sentence summary of what the customer wants and where things stand",`,
    `  "sentiment": "positive | neutral | negative",`,
    `  "nextAction": "one short, concrete next best action for the rep",`,
    `  "suggestedChannel": "the single best channel to reply on, from the allowed list",`,
    `  "draftReply": "a ready-to-send draft reply in our brand voice, plain text, addressed to the customer"`,
    `}`,
    brand ? `\n${brand}` : "",
  ].join("\n");

  // Explicit maxTokens: the helper defaults to 500, which truncates a summary +
  // draft-reply JSON into unparseable output.
  const { text, model } = await aiComplete(prompt, SYSTEM, { maxTokens: 1400 });

  let parsed: Partial<CopilotResult> = {};
  try {
    parsed = JSON.parse(extractJson(text)) as Partial<CopilotResult>;
  } catch {
    // Model returned prose instead of JSON — surface it as the summary rather
    // than failing the whole pane.
    parsed = { summary: text.slice(0, 600) };
  }

  const sentiment = SENTIMENTS.includes(parsed.sentiment as Sentiment) ? (parsed.sentiment as Sentiment) : "neutral";
  const suggestedChannel = reachable.includes(String(parsed.suggestedChannel)) ? String(parsed.suggestedChannel) : reachable[0];

  return {
    summary: (parsed.summary || "").trim() || "No summary available.",
    sentiment,
    nextAction: (parsed.nextAction || "").trim(),
    suggestedChannel,
    draftReply: (parsed.draftReply || "").trim(),
    model,
  };
}
