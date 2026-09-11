/**
 * Why a contact cannot be messaged, and how to say it — the PURE half of
 * consent.
 *
 * This exists as its own module for one reason: `consent.ts` imports `@/db`, so
 * anything importing it drags node-postgres into the bundle. The inbox's channel
 * chips and composer are client components that need only the reason and its
 * wording — they never evaluate consent, which is a server decision — and
 * importing those two names from `consent.ts` pulled `pg` into the browser
 * build, which fails on `util/types`.
 *
 * Nothing here may import anything. The moment it does, the split stops working.
 */

/** Why `canContact()` refused. Ordered by precedence: a do-not-contact tag
 *  blocks every channel, an Omnisend unsubscribe blocks email only. */
export type ContactReason = "do_not_contact" | "unsubscribed";

/** The refusal, in a sentence a rep can act on rather than a code. */
export function contactReasonMessage(reason: ContactReason): string {
  return reason === "unsubscribed"
    ? "This customer is unsubscribed from email."
    : "This customer is tagged “Do not contact”. Remove the tag to message them.";
}
