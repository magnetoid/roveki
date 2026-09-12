/**
 * "Your customer paid" — the moment the order loop closes for a salesperson.
 *
 * Creating the order and sending the pay-link were already covered; nothing told
 * the rep what happened next. A draft sat at 'sent' until someone thought to
 * look, so a payment could land on Friday and be noticed on Monday, and a
 * store-cancelled order (WooCommerce cancels unpaid pending orders once the
 * hold-stock window lapses) killed the pay-link silently — the customer clicking
 * it got an error the rep never knew about.
 *
 * Kept out of order-drafts.ts so the data module stays free of messaging
 * dependencies; the reconciler decides IF something changed, this decides who
 * hears about it.
 */
import { notifySafe } from "@/lib/messaging/notify";
import { appCurrency, formatCurrency } from "@/lib/format";
import { reconcileDraftOrder, reconcileSentDrafts, type DraftReconcileResult } from "./order-drafts";

async function announce(r: DraftReconcileResult): Promise<void> {
  const who = r.customerKey ?? "the customer";
  // Only put a figure in the title when it is the store's figure. The CRM's own
  // estimate excludes VAT and coupons, so "paid £1,015.00" was a confidently
  // wrong statement about someone's money whenever the mirror hadn't caught up.
  // Dropping the number is the honest degradation — the amount is on the draft
  // page, one click away, and the point of the notification is that it's paid.
  const amount = formatCurrency(r.total, r.currency || appCurrency());
  // `who` IS the customer key — an email address, in the title of both of these.
  // The href points at the draft, not at /contacts/, so notify()'s href fallback
  // finds nothing and the row lands with customer_key NULL: invisible to erasure
  // and to a subject-access request, while holding the person's address in plain
  // text. Say who it is about explicitly.
  const about = r.customerKey ?? null;
  await notifySafe(
    [r.ownerId],
    r.to === "paid"
      ? {
          type: "draft_paid",
          title: r.totalIsAuthoritative ? `${who} paid ${amount}` : `${who} has paid`,
          body: `Order #${r.draftId} is paid — the store has it and it's synced here.`,
          href: `/orders/drafts/${r.draftId}`,
          about,
        }
      : {
          type: "draft_cancelled",
          title: `Order for ${who} was cancelled`,
          body: "The store cancelled it, so the payment link no longer works. Worth a call if they still want it.",
          href: `/orders/drafts/${r.draftId}`,
          about,
        },
  );
}

/**
 * Settle the draft behind one store order and tell its owner. Safe to call on
 * every order push: it no-ops unless the draft actually moved, and the move is
 * what gates the notification, so duplicate pushes can't double-announce.
 */
export async function settleDraftForOrder(wooOrderId: number, storeStatus: string): Promise<void> {
  try {
    const r = await reconcileDraftOrder(wooOrderId, storeStatus);
    if (r) await announce(r);
  } catch (err) {
    // Never let this fail an ingest: the money is already recorded, and a missed
    // notification is recoverable by the batch pass below.
    console.error("[order-drafts] settle failed:", err);
  }
}

/** Catch-up pass for pushes we never received. Runs at the end of a sync. */
export async function settleSentDrafts(): Promise<number> {
  try {
    const results = await reconcileSentDrafts();
    for (const r of results) await announce(r);
    return results.length;
  } catch (err) {
    console.error("[order-drafts] batch settle failed:", err);
    return 0;
  }
}
