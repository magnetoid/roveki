"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RiCloseLine, RiSearchLine } from "@/lib/icons/remix-shim";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  LIFECYCLE_STAGES,
  FREQUENCY_BANDS,
  RFM_SEGMENTS,
  REORDER_STATUSES,
} from "@/lib/analytics/constants";
import { FREQUENCY_BAND_LABELS, REORDER_LABELS, labelize } from "@/lib/ui/labels";
import { DateRangePicker } from "@/components/date-range-picker";
import { cn } from "@/lib/utils";

const ALL = "__all__";

export function CustomerFilters({
  tags = [],
}: {
  tags?: { tag: string; count: number }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get("search") ?? "");

  const setParam = useCallback(
    (key: string, value: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (value && value !== ALL) next.set(key, value);
      else next.delete(key);
      next.delete("page");
      router.push(`${pathname}?${next.toString()}`);
    },
    [params, pathname, router],
  );

  const filterSelect = (key: string, placeholder: string, options: { value: string; label: string }[]) => {
    const active = Boolean(params.get(key));
    return (
      <Select value={params.get(key) ?? ALL} onValueChange={(v) => setParam(key, v)}>
        {/* Category label always shows so you can read the whole filter set at a
            glance; the trigger tints when a value is applied. */}
        <SelectTrigger
          size="sm"
          className={cn(
            "w-auto min-w-[124px] gap-1 transition-colors",
            active ? "border-primary/50 bg-primary/5 text-foreground" : "text-muted-foreground",
          )}
        >
          <span className={cn("shrink-0", active ? "text-muted-foreground" : "")}>{placeholder}:</span>
          <SelectValue placeholder="all" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  };

  const hasFilters = ["search", "lifecycle", "band", "rfm", "reorder", "tag", "segmentId", "from", "to", "contacted", "sort"].some(
    (k) => params.get(k),
  );

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2 print:hidden">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setParam("search", search || null);
        }}
        className="flex w-full items-center gap-2 sm:w-auto"
      >
        <div className="relative">
          <RiSearchLine className="absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search email or name…"
            className="h-8 w-full pl-8 sm:w-56"
          />
        </div>
      </form>

      {filterSelect("lifecycle", "Lifecycle", LIFECYCLE_STAGES.map((s) => ({ value: s, label: s })))}
      {filterSelect(
        "band",
        "Frequency",
        FREQUENCY_BANDS.map((b) => ({ value: b, label: FREQUENCY_BAND_LABELS[b] })),
      )}
      {filterSelect("rfm", "RFM", RFM_SEGMENTS.map((s) => ({ value: s, label: s })))}
      {filterSelect(
        "reorder",
        "Reorder",
        REORDER_STATUSES.map((s) => ({ value: s, label: REORDER_LABELS[s] ?? labelize(s) })),
      )}
      {tags.length > 0
        ? filterSelect(
            "tag",
            "Tag",
            tags.map((t) => ({ value: t.tag, label: `${t.tag} (${t.count})` })),
          )
        : null}

      {filterSelect("contacted", "Contacted", [
        { value: "7", label: "Not in 7 days" },
        { value: "14", label: "Not in 14 days" },
        { value: "30", label: "Not in 30 days" },
        { value: "90", label: "Not in 90 days" },
        { value: "never", label: "Never" },
      ])}

      {filterSelect("sort", "Sort", [
        { value: "totalSpent", label: "Spent" },
        { value: "predictedClv", label: "Predicted CLV" },
        { value: "churnRisk", label: "Churn risk" },
        { value: "ordersCount", label: "Orders" },
        { value: "recencyDays", label: "Recency" },
        { value: "daysUntilDue", label: "Reorder due" },
        { value: "last_contacted", label: "Last contacted" },
      ])}

      <DateRangePicker label="Last order" />

      {hasFilters ? (
        <Button
          variant="ghost"
          size="sm"
          className="sm:ml-auto"
          onClick={() => router.push(pathname)}
        >
          <RiCloseLine /> Clear
        </Button>
      ) : null}
    </div>
  );
}
