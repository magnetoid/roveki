"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";

const OPTIONS = [
  { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
] as const;

/**
 * Segmented Day / Week / Month control for the trend charts' bucket size. Writes
 * `?grain=` (omitted for the weekly default) so the server re-buckets on navigate,
 * exactly like the date-range picker.
 */
export function GranularityPicker() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get("grain");
  const current = raw === "day" || raw === "month" ? raw : "week";

  function set(v: string) {
    const next = new URLSearchParams(params.toString());
    if (v === "week") next.delete("grain");
    else next.set("grain", v);
    router.push(`${pathname}?${next.toString()}`);
  }

  return (
    <div className="inline-flex items-center rounded-md border p-0.5" role="group" aria-label="Chart granularity">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => set(o.value)}
          aria-pressed={current === o.value}
          className={cn(
            "rounded px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            current === o.value
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
