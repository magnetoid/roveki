"use client";

import type { ProspectStatus } from "@/lib/leadfinder/types";
import { cn } from "@/lib/utils";

const STATUS_STYLE: Record<ProspectStatus, string> = {
  new: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  imported: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  dismissed: "bg-muted text-muted-foreground",
};

/** Muted status pill. In the search table a "new" prospect reads "Saved". */
export function StatusBadge({ status, newLabel = "New" }: { status: ProspectStatus; newLabel?: string }) {
  const label = status === "new" ? newLabel : status === "imported" ? "Imported" : "Dismissed";
  return (
    <span
      className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLE[status])}
    >
      {label}
    </span>
  );
}

/** "https://www.acme.co.uk/contact" → "acme.co.uk" */
export function shortDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url.replace(/^https?:\/\/(www\.)?/, "").split("/")[0] ?? url;
  }
}

/** "4.6 ★ (128)" — rating comes back as string from the DB, number from Places. */
export function ratingText(rating: string | number | null, count: number | null): string | null {
  if (rating == null) return null;
  const n = Number(rating);
  if (!Number.isFinite(n)) return null;
  return `${n.toFixed(1)} ★${count ? ` (${count})` : ""}`;
}
