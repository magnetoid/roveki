/**
 * Plain-English names for the events the shop reports.
 *
 * A separate, import-free module because the card that renders these is a
 * client component: importing store-events.ts there would drag the database
 * client into the browser bundle, which is the exact shape of a bug this repo
 * has shipped three times (analytics/queries, crm/preferences, calendar).
 *
 * Pinned in both directions by a test — an event the plugin can send that has no
 * label here would render as a raw id like "order.on_hold" in front of a user.
 */

/** Every event name the plugin sends, mapped to what a person would call it. */
export const STORE_EVENT_LABELS: Record<string, string> = {
  "order.created": "Ordered",
  "order.paid": "Paid",
  "order.completed": "Completed",
  "order.cancelled": "Cancelled",
  "order.refunded": "Refunded",
  "order.failed": "Payment failed",
  "order.on_hold": "On hold",
  "order.status_changed": "Status changed",
  "order.updated": "Order edited",
  "order.deleted": "Removed from the shop",
  "customer.created": "Registered",
  "customer.updated": "Details changed",
};

/**
 * Colour by what the event MEANS commercially, not by which entity it touched.
 *
 * Money arriving and money leaving are the two a person scanning a timeline is
 * actually looking for, so they get the two colours that read fastest; the rest
 * stay neutral so they don't compete.
 */
export function storeEventTone(event: string): string {
  if (event === "order.paid" || event === "order.completed") {
    return "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300";
  }
  if (event === "order.refunded" || event === "order.cancelled" || event === "order.failed" || event === "order.deleted") {
    return "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300";
  }
  return "bg-muted text-muted-foreground";
}
