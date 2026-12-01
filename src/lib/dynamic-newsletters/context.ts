import { getDynamicNewsletterSettings, publicBaseUrl } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";
import { storeCurrency } from "@/lib/analytics/queries";
import { loadBestSellers, loadPickCandidates } from "./candidates";
import { loadOwnedBooks, resolveCustomerKey } from "./ownership";
import { fillBookSlots, isOwned, NOTHING_OWNED, type BookCandidate, type FilledSlot, type SlotReason } from "./slots";
import { usesBookTokens, type BookPicks } from "./books";
import { bookVars, noCoverUrl } from "./vars";

/**
 * Each reader's books — the one path a real send, the test email, the wizard
 * preview and "Check a reader" all go through.
 */

export interface BookContext {
  picks: BookCandidate[];
  bestSellers: BookCandidate[];
  /** False while the plugin is off: everyone is treated as owning nothing,
   * so a campaign that already has the block still sends (graceful-off). */
  ownershipOn: boolean;
  currency: string;
  /** The stand-in cover for books without one ("" with no public URL). */
  fallbackImage: string;
}

/** Everything that is the same for every recipient — loaded once per batch. */
export async function loadBookContext(picks: BookPicks | null): Promise<BookContext> {
  const [settings, ownershipOn, currency, base] = await Promise.all([
    getDynamicNewsletterSettings(),
    isPluginEnabled("dynamic-newsletters"),
    storeCurrency(),
    publicBaseUrl(),
  ]);
  const [pickBooks, bestSellers] = await Promise.all([
    loadPickCandidates(picks?.productIds ?? [], settings.shopLinkPattern),
    loadBestSellers({ fillCategoryIds: settings.fillCategoryIds, shopLinkPattern: settings.shopLinkPattern }),
  ]);
  return { picks: pickBooks, bestSellers, ownershipOn, currency, fallbackImage: noCoverUrl(base) };
}

/** One reader's slots, plus the picks passed over because they own them. */
export async function bookSlotsFor(
  ctx: BookContext,
  customerKey: string | null,
): Promise<{ slots: FilledSlot[]; skippedPicks: BookCandidate[]; hasOrders: boolean }> {
  const owned = ctx.ownershipOn && customerKey ? await loadOwnedBooks(customerKey) : NOTHING_OWNED;
  const slots = fillBookSlots(ctx.picks, ctx.bestSellers, owned);
  const usedAsPick = new Set(slots.filter((s) => s.reason === "pick").map((s) => s.book.id));
  const skippedPicks = ctx.picks.filter((b) => !usedAsPick.has(b.id) && isOwned(b, owned));
  const hasOrders = owned.productIds.size + owned.skus.size + owned.titles.size > 0;
  return { slots, skippedPicks, hasOrders };
}

/**
 * Per-recipient `book_N_*` variables for a campaign. Returns {} without any
 * DB work when the body has no book tokens; otherwise loads the shared
 * context once (on first use) and fills each reader's slots.
 */
export function createBookRenderer(c: {
  body: string;
  bookPicks: BookPicks | null;
}): (customerKey: string | null) => Promise<Record<string, string>> {
  if (!usesBookTokens(c.body)) return async () => ({});
  let ctx: Promise<BookContext> | null = null;
  return async (customerKey) => {
    // A failed load is forgotten, not cached: the engine isolates failures per
    // recipient, and one transient DB error must not fail the whole batch.
    ctx ??= loadBookContext(c.bookPicks).catch((err: unknown) => {
      ctx = null;
      throw err;
    });
    const loaded = await ctx;
    const { slots } = await bookSlotsFor(loaded, customerKey);
    return bookVars(
      slots.map((s) => s.book),
      loaded.currency,
      loaded.fallbackImage,
    );
  };
}

/** "Check a reader": the 3 books that email would get today, and why. */
export async function checkReader(
  email: string,
  productIds: number[],
): Promise<{
  hasOrders: boolean;
  books: { id: number; name: string; reason: SlotReason }[];
  skipped: { id: number; name: string }[];
}> {
  const [key, ctx] = await Promise.all([resolveCustomerKey(email), loadBookContext({ productIds, showPrices: true })]);
  const { slots, skippedPicks, hasOrders } = await bookSlotsFor(ctx, key);
  return {
    hasOrders,
    books: slots.map((s) => ({ id: s.book.id, name: s.book.name, reason: s.reason })),
    skipped: skippedPicks.map((b) => ({ id: b.id, name: b.name })),
  };
}
