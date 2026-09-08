import type { TriagedConversation } from "@/lib/messaging/inbox-state";

/** A selection can be an existing conversation or a fresh ad-hoc recipient. */
export type Selection =
  | { mode: "conversation"; conv: TriagedConversation }
  | { mode: "new"; customerKey: string | null; name: string; address: string; channel: string };

export interface SearchHit {
  customerKey: string;
  name: string | null;
  email: string | null;
  phone: string | null;
}

export const hitName = (h: SearchHit) => h.name ?? h.email ?? h.customerKey;
