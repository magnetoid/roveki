import type { TriagedConversation } from "@/lib/messaging/inbox-state";

/** A selection can be an existing conversation or a fresh ad-hoc recipient. */
export type Selection =
  | { mode: "conversation"; conv: TriagedConversation }
  | { mode: "new"; customerKey: string | null; name: string; address: string; channel: string };

/** One row of the recipient picker — the shape `/api/customers/search` returns
 * (`PickerCustomer`). `company` and `lifecycleStage` were being dropped here
 * rather than in the query: the API had always sent the company, and the picker
 * rendered a lone person's name for what is, to the business, an account. */
export interface SearchHit {
  customerKey: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  /** New / Active / At-Risk / Lapsed / Churned, or null before the first
   *  recompute. This is the app's real lifecycle vocabulary — there is no
   *  "prospect" stage on a customer; that word belongs to Lead Finder rows,
   *  which are a different entity and are not searchable here. */
  lifecycleStage: string | null;
}

export const hitName = (h: SearchHit) => h.name ?? h.email ?? h.customerKey;
