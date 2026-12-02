"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SearchIcon, XIcon } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/date-range-picker";
import { useStoreOn } from "@/components/plugins-provider";
import { cn } from "@/lib/utils";

const ALL = "__all__";

/** Companies filter bar — mirrors the Contacts filters: search, country, sort,
 * "with orders" and the last-order date range, all driven through the URL so the
 * server component re-queries. */
export function CompanyFilters({ countries = [] }: { countries?: string[] }) {
  const storeOn = useStoreOn();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get("q") ?? "");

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

  const hasFilters = ["q", "country", "hasOrders", "sort", "dir", "from", "to"].some((k) => params.get(k));

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2 print:hidden">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setParam("q", search || null);
        }}
        className="flex w-full items-center gap-2 sm:w-auto"
      >
        <div className="relative">
          <SearchIcon className="absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search companies…"
            className="h-8.5 w-full pl-8 sm:w-56"
          />
        </div>
      </form>

      {countries.length > 0
        ? filterSelect("country", "Country", countries.map((c) => ({ value: c, label: c })))
        : null}

      {storeOn ? filterSelect("hasOrders", "Orders", [{ value: "yes", label: "With orders only" }]) : null}

      {filterSelect(
        "sort",
        "Sort",
        storeOn
          ? [
              { value: "totalSpent", label: "Total spend" },
              { value: "contacts", label: "Contacts" },
              { value: "orders", label: "Orders" },
              { value: "lastOrderAt", label: "Last order" },
              { value: "name", label: "Name" },
            ]
          : [
              { value: "contacts", label: "Contacts" },
              { value: "name", label: "Name" },
            ],
      )}

      {storeOn ? <DateRangePicker label="Last order" /> : null}

      {hasFilters ? (
        <Button variant="ghost" size="sm" className="sm:ml-auto" onClick={() => router.push(pathname)}>
          <XIcon /> Clear
        </Button>
      ) : null}
    </div>
  );
}
