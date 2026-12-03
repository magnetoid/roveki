/**
 * The personalization tokens the email designer offers.
 *
 * SINGLE braces, because that is the only syntax renderTemplate() matches
 * (`/\{(\w+)(?:\|([^{}]*))?\}/`). `{{first_name}}` — the syntax most other
 * email tools teach — is not a token here: it would leave the building as
 * literal text in front of every recipient. Showing the token rather than a
 * friendly label is deliberate for the same reason, so the string people see
 * in the rail is the string that works when they type it by hand.
 *
 * Pure module — imported by the client designer, so no DB and no server-only
 * imports. The real values are filled per recipient at send time by
 * buildTemplateVars(); `sample` is what the Preview resolves against.
 */
import { STORE_MERGE_FIELDS, withoutStore } from "@/lib/store/visibility";

export interface MergeField {
  /** Bare token name. The pill renders it as `{token}`. */
  token: string;
  label: string;
  /** Sample value — Preview only, never sent. */
  sample: string;
}

/**
 * In the order the rail lists them: the name people reach for first, then the
 * rest of the contact record, then the one value that is computed rather than
 * stored.
 *
 * {name}, {clinic} and {product} are deliberately absent even though
 * buildTemplateVars() fills them: the first two substitute invented fallbacks
 * ("there", "your clinic") and the third is empty outside an automation step
 * that sets it. A token that quietly invents its own value is not something to
 * put in a palette.
 */
export const MERGE_FIELDS: MergeField[] = [
  { token: "first_name", label: "First name", sample: "Alex" },
  { token: "last_name", label: "Last name", sample: "Rivera" },
  { token: "full_name", label: "Full name", sample: "Alex Rivera" },
  { token: "company", label: "Company / clinic", sample: "Rivera Aesthetics" },
  { token: "email", label: "Email", sample: "alex@example.com" },
  { token: "city", label: "City", sample: "London" },
  { token: "country", label: "Country", sample: "United Kingdom" },
  // customer_metrics.recency_days — days since their last order. Empty for a
  // contact who has never ordered, so it wants a fallback in copy:
  // "{days_since_order|a while}".
  { token: "days_since_order", label: "Days since last order", sample: "43" },
];

/** The fields the designer offers: all of them with the online store on, and
 * none drawn from order data with it off. A design that already uses one keeps
 * it, and it is still filled at send time. */
export function mergeFieldsFor(storeOn: boolean): MergeField[] {
  return withoutStore(MERGE_FIELDS, (f) => f.token, STORE_MERGE_FIELDS, storeOn);
}

/** What the rail says under the pills. It names BOTH insertion paths because
 * the RTE dropdown is the only caret-accurate one — clicking a pill appends to
 * the selected text block, which is a different (and coarser) thing. */
export const MERGE_FIELD_CAPTION =
  "Filled in per recipient at send time. Click one to add it to the text block you have selected, or use “Insert field” while editing text.";

/** Sample personalization for the Preview. Covers the palette plus the three
 * tokens buildTemplateVars() also fills but the palette hides, so an older
 * design that already uses {name} still previews filled in. */
export const SAMPLE_MERGE_VARS: Record<string, string> = {
  ...Object.fromEntries(MERGE_FIELDS.map((f) => [f.token, f.sample])),
  name: "Alex",
  clinic: "Rivera Aesthetics",
  product: "Roveki Serum",
};
