import { escapeHtml } from "@/lib/html";
import { formatPrice } from "@/lib/campaigns/commerce-mjml";
import { BOOK_SLOTS, type BookCandidate } from "./slots";

/** The fields each book slot carries in the saved body: `{book_1_name}` etc. */
export const BOOK_FIELDS = ["name", "image", "url", "price"] as const;
export type BookField = (typeof BOOK_FIELDS)[number];

/** Where the stand-in cover is served, under the app's public base URL. A
 * .png, so the login proxy lets email clients fetch it. */
export const NO_COVER_PATH = "/email/no-cover.png";

/** The stand-in cover's absolute URL, or "" when there is no public base. */
export function noCoverUrl(base: string): string {
  return base ? `${base.replace(/\/+$/, "")}${NO_COVER_PATH}` : "";
}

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
export function bookVars(books: BookCandidate[], currency: string, fallbackImage = ""): Record<string, string> {
  const vars: Record<string, string> = {};
  for (let i = 0; i < BOOK_SLOTS; i++) {
    const b = books[i];
    const n = i + 1;
    vars[`book_${n}_name`] = b ? escapeHtml(b.name) : "";
    // The saved grid always has an image, so a book without a cover gets the
    // stand-in rather than an empty src. An unfilled slot stays empty.
    vars[`book_${n}_image`] = b ? escapeHtml(b.imageUrl || fallbackImage) : "";
    vars[`book_${n}_url`] = b?.permalink ? escapeHtml(b.permalink) : "";
    vars[`book_${n}_price`] = b?.price ? escapeHtml(formatPrice(b.price, currency)) : "";
  }
  return vars;
}
