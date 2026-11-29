"use client";

import { useCallback, useState } from "react";
import type { LeadProspect, LeadSearch } from "@/db/schema";
import type { ProspectStatus } from "@/lib/leadfinder/types";
import type { ProspectMatch } from "@/lib/growth/prospect-match";
import { cn } from "@/lib/utils";
import { SearchesPanel } from "./searches-panel";
import { ProspectsPanel } from "./prospects-panel";

/** Lead Finder — "Searches" (shared saved searches, threaded) and "Prospects"
 * (saved leads) tabs. Prospect state lives here so saves/imports stay in sync
 * across both tabs. */
export function LeadFinder({
  initialProspects,
  initialSearches,
  initialMatches,
  initialSaved,
}: {
  initialProspects: LeadProspect[];
  initialSearches: LeadSearch[];
  initialMatches: Record<string, ProspectMatch>;
  initialSaved: Record<string, ProspectStatus>;
}) {
  const [tab, setTab] = useState<"searches" | "prospects">("searches");
  const [prospects, setProspects] = useState<LeadProspect[]>(initialProspects);

  const mergeProspects = useCallback((incoming: LeadProspect[]) => {
    if (!incoming.length) return;
    setProspects((prev) => {
      const ids = new Set(incoming.map((p) => p.id));
      const merged = [...incoming, ...prev.filter((p) => !ids.has(p.id))];
      merged.sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
      return merged;
    });
  }, []);

  const updateProspect = useCallback((p: LeadProspect) => {
    setProspects((prev) => prev.map((x) => (x.id === p.id ? p : x)));
  }, []);

  const removeProspect = useCallback((id: number) => {
    setProspects((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const tabs = [
    { id: "searches" as const, label: "Searches" },
    { id: "prospects" as const, label: `Prospects (${prospects.length})` },
  ];

  return (
    <div>
      {/* Plain-React tabs (no base-ui) */}
      <div className="mb-4 inline-flex items-center gap-1 rounded-lg bg-muted p-1 text-sm">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              "rounded-md px-3 py-1 font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              tab === t.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className={tab === "searches" ? "" : "hidden"}>
        <SearchesPanel
          initialSearches={initialSearches}
          initialMatches={initialMatches}
          initialSaved={initialSaved}
          onProspectsSaved={mergeProspects}
        />
      </div>
      <div className={tab === "prospects" ? "" : "hidden"}>
        <ProspectsPanel prospects={prospects} onUpdate={updateProspect} onRemove={removeProspect} />
      </div>
    </div>
  );
}
