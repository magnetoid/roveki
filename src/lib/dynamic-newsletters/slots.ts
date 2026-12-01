import type { CampaignProduct } from "@/lib/campaigns/commerce-mjml";
import { normaliseTitle } from "./titles";

/**
 * Which books a reader gets. Pure and client-safe: the DB work (loading picks,
 * best-sellers and the reader's orders) lives in candidates.ts / ownership.ts.
 */

/** Books shown per email. The saved body has exactly this many token slots. */
export const BOOK_SLOTS = 3;
/** Books an author may pick for one block. */
export const MAX_BOOK_PICKS = 12;

export interface BookCandidate extends CampaignProduct {
  /** Every SKU that identifies this book: the product's own and each variant's. */
  skus: string[];
}

/** What a reader has bought. SKUs lower-cased and trimmed; titles normalised. */
export interface OwnedBooks {
  productIds: Set<number>;
  skus: Set<string>;
  titles: Set<string>;
}

export const NOTHING_OWNED: OwnedBooks = Object.freeze({
  productIds: new Set<number>(),
  skus: new Set<string>(),
  titles: new Set<string>(),
});

export type SlotReason = "pick" | "best-seller" | "owned-pick" | "owned-best-seller";

export interface FilledSlot {
  book: BookCandidate;
  reason: SlotReason;
}

/** Owned when any of the reader's lines matches by product, SKU or title. */
export function isOwned(book: BookCandidate, owned: OwnedBooks): boolean {
  if (owned.productIds.has(book.id)) return true;
  for (const sku of book.skus) {
    const k = sku.trim().toLowerCase();
    if (k && owned.skus.has(k)) return true;
  }
  const title = normaliseTitle(book.name);
  return title !== "" && owned.titles.has(title);
}

/**
 * Fill up to `slots` books: unowned picks (author's order), unowned
 * best-sellers, owned picks, owned best-sellers. A product or a title is
 * never used twice, so two formats of one book never share an email.
 */
export function fillBookSlots(
  picks: BookCandidate[],
  bestSellers: BookCandidate[],
  owned: OwnedBooks,
  slots: number = BOOK_SLOTS,
): FilledSlot[] {
  const out: FilledSlot[] = [];
  const usedIds = new Set<number>();
  const usedTitles = new Set<string>();
  const passes: [BookCandidate[], boolean, SlotReason][] = [
    [picks, false, "pick"],
    [bestSellers, false, "best-seller"],
    [picks, true, "owned-pick"],
    [bestSellers, true, "owned-best-seller"],
  ];
  for (const [list, wantOwned, reason] of passes) {
    for (const book of list) {
      if (out.length >= slots) return out;
      if (usedIds.has(book.id) || isOwned(book, owned) !== wantOwned) continue;
      const title = normaliseTitle(book.name);
      if (title && usedTitles.has(title)) continue;
      out.push({ book, reason });
      usedIds.add(book.id);
      if (title) usedTitles.add(title);
    }
  }
  return out;
}
