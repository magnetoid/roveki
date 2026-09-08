export const FREQUENCY_BAND_LABELS: Record<string, string> = {
  one_time: "One-time",
  occasional: "Occasional",
  regular: "Regular",
  frequent_vip: "Frequent / VIP",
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

export function labelize(value: string | null | undefined): string {
  if (!value) return "—";
  return value.replace(/_/g, " ");
}
