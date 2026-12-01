import { productGridMjml, type CampaignProduct, type CommerceOpts } from "@/lib/campaigns/commerce-mjml";
import { BOOK_SLOTS, MAX_BOOK_PICKS } from "./slots";
import { bookToken } from "./vars";

/**
 * The "Books for this reader" section, in MJML. Pure and client-safe.
 *
 * On the canvas the section is the ordinary product grid of the author's first
 * 3 picks, so the designer shows something real. When the design is saved, the
 * designer swaps that section for the SAME grid built from `{book_N_*}` tokens,
 * and the send fills the tokens per recipient. MJML keeps the tokens intact in
 * `src` and `href` (checked on mjml-browser 4.18.0).
 */

export const BOOKS_KIND = "books";

/** What a campaign stores about its books block. */
export interface BookPicks {
  /** Product ids in the author's order, at most MAX_BOOK_PICKS. */
  productIds: number[];
  showPrices: boolean;
}

/** The canvas section: the first BOOK_SLOTS picks, marked as the books block. */
export function booksSectionMjml(picks: CampaignProduct[], o: CommerceOpts): string {
  return productGridMjml(picks.slice(0, BOOK_SLOTS), o, BOOKS_KIND);
}

/** The saved section: the same grid with a token in every value. */
export function booksTokenSectionMjml(o: CommerceOpts): string {
  const slots: CampaignProduct[] = Array.from({ length: BOOK_SLOTS }, (_, i) => ({
    id: 0,
    name: bookToken(i + 1, "name"),
    imageUrl: bookToken(i + 1, "image"),
    permalink: bookToken(i + 1, "url"),
    // formatPrice returns a non-number unchanged, so the token survives.
    price: bookToken(i + 1, "price"),
    regularPrice: null,
    sku: null,
  }));
  return productGridMjml(slots, o, BOOKS_KIND);
}

// The books section's opening tag, wherever GrapesJS puts the marker among the
// section's attributes. mj-section never nests inside mj-section, so the first
// closing tag after it is its own.
const BOOKS_OPEN = /<mj-section\b[^>]*\bdata-roveki-kind=(["'])books\1[^>]*>/;
const SECTION_CLOSE = "</mj-section>";

export function hasBooksSection(mjml: string): boolean {
  return BOOKS_OPEN.test(mjml);
}

/** Replace the books section with `replacement`; unchanged when there is none. */
export function swapBooksSection(mjml: string, replacement: string): string {
  const m = BOOKS_OPEN.exec(mjml);
  if (!m) return mjml;
  const close = mjml.indexOf(SECTION_CLOSE, m.index + m[0].length);
  if (close < 0) return mjml;
  return mjml.slice(0, m.index) + replacement + mjml.slice(close + SECTION_CLOSE.length);
}

/** Whether a saved body has book slots for the send to fill. */
export function usesBookTokens(body: string): boolean {
  return /\{book_[1-9]\d*_(?:name|image|url|price)\}/.test(body);
}

/** Positive integer ids, first occurrence kept, capped; null when none. */
export function sanitiseBookPicks(v: unknown): BookPicks | null {
  if (!v || typeof v !== "object") return null;
  const raw = (v as { productIds?: unknown }).productIds;
  const ids: number[] = [];
  if (Array.isArray(raw)) {
    for (const x of raw) {
      if (typeof x === "number" && Number.isInteger(x) && x > 0 && !ids.includes(x)) ids.push(x);
      if (ids.length >= MAX_BOOK_PICKS) break;
    }
  }
  if (ids.length === 0) return null;
  return { productIds: ids, showPrices: (v as { showPrices?: unknown }).showPrices !== false };
}
