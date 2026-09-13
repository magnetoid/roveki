/**
 * Contacts derived from order billing details, month-windowed so a full
 * history can be pulled without one enormous request.
 *
 * Split from the single 1,393-line sync.ts on its own section markers (ADR
 * 0025): the seams were already drawn, they just were not files.
 */
import { type WooOrderRaw } from "../client";
import { contactFromBilling, upsertContacts, type ContactInput } from "../contacts";

import { gmt, paginate } from "./shared";
export const CONTACT_FIELDS = "id,customer_id,date_created_gmt,billing";

/**
 * The (after, before) pairs a month-windowed backfill walks, oldest first.
 *
 * The windows OVERLAP by a second, deliberately.
 *
 * WooCommerce passes `after` and `before` straight to WP_Date_Query, whose
 * bounds are EXCLUSIVE by default. The two backfills below used to end one
 * window at `before: <1st, 00:00:00>` and start the next at `after: <that same
 * instant>` — so an order created exactly then satisfied neither: too late for
 * the window that ended there, too early for the one that began there. It was
 * not fetched by either pass, and nothing anywhere reported a gap.
 *
 * Rare (Woo timestamps are second-resolution, so it needs an order placed in one
 * particular second out of each month) but silent and permanent when it happens:
 * that customer's billing details never reach customer_contact, and that order's
 * shipping, coupons and refund never reach woo_orders.
 *
 * Nudging each window's `after` back one second closes the seam. The cost is
 * that orders in the final second of a month are fetched by two windows, and
 * both callers are idempotent upserts, so a duplicate fetch costs a row rewrite
 * and nothing else. Overlap is the cheap failure; a gap is the expensive one.
 */
export function monthWindows(from: Date, now: Date): { after: string; before: string }[] {
  const out: { after: string; before: string }[] = [];
  let winStart = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  while (winStart <= now) {
    const winEnd = new Date(Date.UTC(winStart.getUTCFullYear(), winStart.getUTCMonth() + 1, 1));
    out.push({ after: new Date(winStart.getTime() - 1000).toISOString(), before: winEnd.toISOString() });
    winStart = winEnd;
  }
  return out;
}

/** Backfill customer_contact from historical order billing — billing-only
 * (tiny payloads, no order rewrite), month-windowed to keep pagination shallow. */
export async function syncContacts(
  opts: { after?: Date } = {},
): Promise<{ contacts: number; pages: number }> {
  let contacts = 0;
  let pages = 0;
  const startBound = opts.after ?? new Date(Date.UTC(2015, 0, 1));
  for (const win of monthWindows(startBound, new Date())) {
    for await (const batch of paginate<WooOrderRaw>("orders", {
      status: "any",
      dates_are_gmt: true,
      _fields: CONTACT_FIELDS,
      ...win,
    })) {
      pages += 1;
      contacts += await upsertContacts(
        batch
          .map((o) => contactFromBilling(o.billing, gmt(o.date_created_gmt)))
          .filter((c): c is ContactInput => c !== null),
      );
    }
  }
  return { contacts, pages };
}

// Fetch only the fields we store — dramatically smaller/faster responses than
// the full order payload (meta_data, _links, etc.), which we don't keep.
