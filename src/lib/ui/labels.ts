export const FREQUENCY_BAND_LABELS: Record<string, string> = {
  one_time: "One-time",
  occasional: "Occasional",
  regular: "Regular",
  frequent_vip: "Frequent / VIP",
};

/** The same bands at column width. "Frequent / VIP" is the honest full name and
 * stays the label in every picker; a 90px table cell truncates it to "Frequent
 * /…", which reads as a different band. Short forms only — never a new meaning. */
export const FREQUENCY_BAND_SHORT: Record<string, string> = {
  one_time: "One-time",
  occasional: "Occasional",
  regular: "Regular",
  frequent_vip: "VIP",
};

export const REORDER_LABELS: Record<string, string> = {
  overdue: "Overdue",
  due_soon: "Due soon",
  coming_up: "Coming up",
  not_yet: "Not yet",
  unknown: "Unknown",
};

export const CATEGORY_LABELS: Record<string, string> = {
  rfm: "RFM",
  lifecycle: "Lifecycle",
  frequency: "Frequency",
  product: "Per-product",
  replenishment: "Replenishment",
  value: "Value",
  crosssell: "Cross-sell",
  custom: "Custom",
};

/* Status badges use soft tints (10% fill + toned text + hairline border), not
 * saturated fills — long lists stay calm and colour only signals, it doesn't
 * shout. Colour is reserved for state; everything else stays neutral. */

export function lifecycleBadgeClass(stage: string | null): string {
  switch (stage) {
    case "Active":
      return "border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
    case "New":
      return "border border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400";
    case "At-Risk":
      return "border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400";
    case "Lapsed":
      return "border border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-400";
    case "Churned":
      return "border border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-400";
    default:
      return "border border-border bg-muted text-muted-foreground";
  }
}

export function reorderBadgeClass(status: string | null): string {
  switch (status) {
    case "overdue":
      return "border border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-400";
    case "due_soon":
      return "border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400";
    case "coming_up":
      return "border border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400";
    default:
      return "border border-border bg-muted text-muted-foreground";
  }
}

/** One colour language for Woo order statuses everywhere they appear (/orders,
 * order detail, contact 360 order history) — same status, same tint. */
export function orderStatusBadgeClass(status: string | null | undefined): string {
  switch (status) {
    case "completed":
      return "border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
    case "processing":
      return "border border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400";
    case "pending":
    case "on-hold":
      return "border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400";
    case "cancelled":
      return "border border-border bg-muted text-muted-foreground";
    case "refunded":
    case "failed":
      return "border border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-400";
    default:
      return "border border-border bg-muted text-muted-foreground";
  }
}

/** Woo order statuses, spelled the way a person says them. The raw slugs are
 * store-internal ("on-hold", "checkout-draft"); `capitalize` on the slug renders
 * "On-hold", which reads as a system value rather than a state of the order.
 * Anything not listed falls back to a de-slugged form so a status WooCommerce
 * (or a plugin) adds later still appears, rather than vanishing from the UI. */
export const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  processing: "Processing",
  "on-hold": "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
  refunded: "Refunded",
  failed: "Failed",
  trash: "Trashed",
  "checkout-draft": "Checkout draft",
};

export function orderStatusLabel(status: string | null | undefined): string {
  if (!status) return "—";
  return (
    ORDER_STATUS_LABELS[status] ??
    status.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase())
  );
}

export function labelize(value: string | null | undefined): string {
  if (!value) return "—";
  return value.replace(/_/g, " ");
}
