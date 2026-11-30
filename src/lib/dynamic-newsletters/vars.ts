import { escapeHtml } from "@/lib/html";
import { formatPrice } from "@/lib/campaigns/commerce-mjml";
import { BOOK_SLOTS, type BookCandidate } from "./slots";

/** The fields each book slot carries in the saved body: `{book_1_name}` etc. */
export const BOOK_FIELDS = ["name", "image", "url", "price"] as const;
export type BookField = (typeof BOOK_FIELDS)[number];

/** `{book_2_url}` — the token a saved body carries for one slot's field. */
export function bookToken(slot: number, field: BookField): string {
  return `{book_${slot}_${field}}`;
}

/**
 * The `book_N_*` variables for one recipient. Always every key for every slot,
 * so a slot the catalogue couldn't fill renders as an empty string rather
 * than a literal token. Values are HTML-escaped HERE, once: renderTemplate
 * inserts values verbatim, and the tokens sit in both text and attributes.
 */
export function bookVars(books: BookCandidate[], currency: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (let i = 0; i < BOOK_SLOTS; i++) {
    const b = books[i];
    const n = i + 1;
    vars[`book_${n}_name`] = b ? escapeHtml(b.name) : "";
    vars[`book_${n}_image`] = b?.imageUrl ? escapeHtml(b.imageUrl) : "";
    vars[`book_${n}_url`] = b?.permalink ? escapeHtml(b.permalink) : "";
    vars[`book_${n}_price`] = b?.price ? escapeHtml(formatPrice(b.price, currency)) : "";
  }
  return vars;
}
