/** Pure helpers for conversation identity — safe to import from client
 * components (no DB imports). Conversations in the hub are DERIVED (per
 * customer / chat session / unknown sender); triage state hangs off this
 * (kind, refKey) pair. */
import type { Conversation } from "@/lib/messaging/inbox";

export type ConversationKind = "customer" | "chat" | "unknown";

/** The (kind, refKey) identity of a derived conversation. */
export function conversationRef(
  c: Pick<Conversation, "kind" | "customerKey" | "sessionId" | "channel" | "sender">,
): { kind: ConversationKind; refKey: string } {
  if (c.kind === "chat") return { kind: "chat", refKey: String(c.sessionId ?? "") };
  if (c.kind === "unknown") return { kind: "unknown", refKey: `${c.channel}:${c.sender ?? ""}` };
  return { kind: "customer", refKey: c.customerKey ?? "" };
}
