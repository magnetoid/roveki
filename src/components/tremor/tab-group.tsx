"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

export interface TabItem {
  key: string;
  label: React.ReactNode;
}

/**
 * A segmented tab bar — controlled (pass `value` + `onChange`) or uncontrolled
 * (pass `defaultValue`). Plain React on purpose; used to switch the metric shown
 * in a single chart panel.
 */
export function TabGroup({
  tabs,
  value,
  defaultValue,
  onChange,
  className,
}: {
  tabs: TabItem[];
  value?: string;
  defaultValue?: string;
  onChange?: (key: string) => void;
  className?: string;
}) {
  const [internal, setInternal] = useState(defaultValue ?? tabs[0]?.key);
  const active = value ?? internal;
  const pick = (k: string) => {
    if (value === undefined) setInternal(k);
    onChange?.(k);
  };
  return (
    <div className={cn("inline-flex items-center gap-0.5 rounded-lg border bg-muted/40 p-0.5", className)} role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={active === t.key}
          onClick={() => pick(t.key)}
          className={cn(
            "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
            active === t.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
