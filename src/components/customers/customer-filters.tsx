"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronDownIcon, SearchIcon, XIcon } from "lucide-react";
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
import { withoutStore } from "@/lib/store/visibility";
import { useStoreOn } from "@/components/plugins-provider";

const ALL = "__all__";

/** Sort options that rank by store data. */
const STORE_SORT_KEYS: ReadonlySet<string> = new Set([
  "totalSpent", "predictedClv", "churnRisk", "ordersCount", "recencyDays", "daysUntilDue",
]);

/** The filters the design keeps in view, and the ones it folds away. Every one
 * of them stays live — the segment page renders this same component and links
 * into all of them — but a row of nine selects is a wall, and four of them
 * (Reorder, Contacted, Sort, Last order) answer questions the saved-view chips
 * above already answer better. They open on demand, and open automatically
 * when one of them is already applied so an active filter is never hidden. */
const FOLDED_KEYS = ["reorder", "contacted", "sort", "from", "to"];
const FILTER_KEYS = ["search", "lifecycle", "band", "rfm", "reorder", "tag", "segmentId", "from", "to", "contacted", "sort"];

export function CustomerFilters({
  tags = [],
}: {
  tags?: { tag: string; count: number }[];
}) {
  const storeOn = useStoreOn();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get("search") ?? "");
  const foldedActive = FOLDED_KEYS.some((k) => params.get(k));
  const [more, setMore] = useState(foldedActive);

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

  /**
   * One filter select. The trigger reads as the category name alone until a
   * value is chosen, then as "Lifecycle: At-Risk" — the label is looked up here
   * rather than left to the primitive, which only knows an item's text once the
   * list has been opened and would otherwise print the raw value.
   */
  const filterSelect = (key: string, label: string, options: { value: string; label: string }[]) => {
    const current = params.get(key);
    const active = Boolean(current);
    const currentLabel = options.find((o) => o.value === current)?.label;
    return (
      <Select value={current ?? ALL} onValueChange={(v) => setParam(key, v)}>
        <SelectTrigger
          className={cn(
            "w-auto gap-1 transition-colors",
            active ? "border-foreground/40 bg-accent text-foreground" : "text-label",
          )}
        >
          <SelectValue placeholder={label}>
            {() => (
              <span className="inline-flex items-center gap-1">
                {label}
                {active ? <span className="font-medium">{currentLabel ?? current}</span> : null}
              </span>
            )}
          </SelectValue>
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

  const hasFilters = FILTER_KEYS.some((k) => params.get(k));

  return (
    <div className="flex flex-col gap-2 print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setParam("search", search || null);
          }}
          className="flex w-full items-center gap-2 sm:w-auto"
        >
          <div className="relative">
            <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email or company…"
              className="w-full pl-8 sm:w-[230px]"
            />
          </div>
        </form>

        {storeOn ? filterSelect("lifecycle", "Lifecycle", LIFECYCLE_STAGES.map((s) => ({ value: s, label: s }))) : null}
        {storeOn ? filterSelect(
          "band",
          "Band",
          FREQUENCY_BANDS.map((b) => ({ value: b, label: FREQUENCY_BAND_LABELS[b] })),
        ) : null}
        {storeOn ? filterSelect("rfm", "RFM", RFM_SEGMENTS.map((s) => ({ value: s, label: s }))) : null}
        {tags.length > 0
          ? filterSelect(
              "tag",
              "Tag",
              tags.map((t) => ({ value: t.tag, label: `${t.tag} (${t.count})` })),
            )
          : null}

        <Button
          type="button"
          variant="outline"
          onClick={() => setMore((v) => !v)}
          aria-expanded={more}
          className={cn(foldedActive ? "border-foreground/40 text-foreground" : "text-label")}
        >
          More filters
          <ChevronDownIcon className={cn("size-3.5 transition-transform", more && "rotate-180")} />
        </Button>

        {hasFilters ? (
          <Button variant="ghost" onClick={() => router.push(pathname)}>
            <XIcon /> Clear
          </Button>
        ) : null}
      </div>

      {more ? (
        <div className="flex flex-wrap items-center gap-2">
          {storeOn
            ? filterSelect(
                "reorder",
                "Reorder",
                REORDER_STATUSES.map((s) => ({ value: s, label: REORDER_LABELS[s] ?? labelize(s) })),
              )
            : null}
          {filterSelect("contacted", "Contacted", [
            { value: "7", label: "Not in 7 days" },
            { value: "14", label: "Not in 14 days" },
            { value: "30", label: "Not in 30 days" },
            { value: "90", label: "Not in 90 days" },
            { value: "never", label: "Never" },
          ])}
          {filterSelect(
            "sort",
            "Sort",
            withoutStore(
              [
                { value: "totalSpent", label: "Spend" },
                { value: "predictedClv", label: "Predicted CLV" },
                { value: "churnRisk", label: "Churn risk" },
                { value: "ordersCount", label: "Orders" },
                { value: "recencyDays", label: "Recency" },
                { value: "daysUntilDue", label: "Reorder due" },
                { value: "last_contacted", label: "Last contacted" },
              ],
              (o) => o.value,
              STORE_SORT_KEYS,
              storeOn,
            ),
          )}
          {storeOn ? <DateRangePicker label="Last order" /> : null}
        </div>
      ) : null}
    </div>
  );
}
