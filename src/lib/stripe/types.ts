/**
 * Client-safe Stripe/invoice types (no DB or server imports) so they can be
 * embedded in the Drizzle schema via `$type<>()` and shared with client
 * components — same split as segments/automation types.
 */

/** A single invoice line. `unitAmount` is in MAJOR currency units (e.g. pounds,
 * not pence); we convert to Stripe's minor units at the API boundary. */
export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unitAmount: number;
}

/** Mirrors Stripe invoice statuses (draft → open → paid | void | uncollectible). */
export type InvoiceStatus = "draft" | "open" | "paid" | "void" | "uncollectible";

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: "Draft",
  open: "Awaiting payment",
  paid: "Paid",
  void: "Void",
  uncollectible: "Uncollectible",
};

export function lineSubtotal(items: InvoiceLineItem[]): number {
  return items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitAmount) || 0), 0);
}
