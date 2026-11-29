"use client";

import { useCallback, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, ExternalLinkIcon, LoaderCircleIcon, MapPinIcon, PhoneIcon, RefreshCwIcon, SearchIcon, Trash2Icon, UserPlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { LeadProspect, LeadSearch } from "@/db/schema";
import type { PlaceResult, ProspectStatus } from "@/lib/leadfinder/types";
import type { ProspectMatch } from "@/lib/growth/prospect-match";
import { ratingText, shortDomain } from "./shared";
import { ImportProspectDialog } from "./import-prospect-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

const MIN_RATINGS = [
  { value: "", label: "Any rating" },
  { value: "3.5", label: "3.5+" },
  { value: "4", label: "4.0+" },
  { value: "4.5", label: "4.5+" },
] as const;

interface SearchResponse {
  search?: LeadSearch;
  matches?: Record<string, ProspectMatch>;
  saved?: Record<string, ProspectStatus>;
  error?: string;
}

function relTime(d: string | Date | null): string {
  if (!d) return "";
  const s = Math.floor((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Lead Finder — shared saved searches as collapsible threads. Every search is
 * cached (re-opening never re-scrapes) and every result is cross-referenced
 * against the customer database so already-known businesses are marked. */
export function SearchesPanel({
  initialSearches,
  initialMatches,
  initialSaved,
  onProspectsSaved,
}: {
  initialSearches: LeadSearch[];
  initialMatches: Record<string, ProspectMatch>;
  initialSaved: Record<string, ProspectStatus>;
  onProspectsSaved: (p: LeadProspect[]) => void;
}) {
  const [searches, setSearches] = useState(initialSearches);
  const [matches, setMatches] = useState(initialMatches);
  const [savedStatus, setSavedStatus] = useState(initialSaved);
  const [added, setAdded] = useState<Record<string, string>>({}); // placeId → customerKey (this session)
  const [query, setQuery] = useState("");
  const [minRating, setMinRating] = useState("");
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set(initialSearches[0] ? [initialSearches[0].id] : []));
  const [hideKnown, setHideKnown] = useState(false);
  const [importFor, setImportFor] = useState<LeadProspect | null>(null);
  const [confirmDel, setConfirmDel] = useState<number | null>(null);
  const [searching, startSearch] = useTransition();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [addingPlace, setAddingPlace] = useState<string | null>(null);

  const mergeResponse = useCallback((d: SearchResponse) => {
    if (d.matches) setMatches((prev) => ({ ...prev, ...d.matches }));
    if (d.saved) setSavedStatus((prev) => ({ ...prev, ...d.saved }));
    if (d.search) {
      const s = d.search;
      setSearches((prev) => [s, ...prev.filter((x) => x.id !== s.id)]);
      setExpanded((prev) => new Set(prev).add(s.id));
    }
  }, []);

  function runSearch() {
    const q = query.trim();
    if (!q) return toast.error("Enter what to search for.");
    const min = minRating ? Number(minRating) : null;
    startSearch(async () => {
      try {
        const res = await fetch("/api/leadfinder/search", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: q, minRating: min }),
        });
        const d = (await res.json().catch(() => ({}))) as SearchResponse;
        if (!res.ok) throw new Error(d.error ?? "Search failed");
        mergeResponse(d);
        setQuery("");
        if (!d.search?.resultCount) toast.message("No businesses found — try a broader term or a different town.");
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Search failed");
      }
    });
  }

  function refresh(id: number) {
    setBusyId(id);
    (async () => {
      try {
        const res = await fetch(`/api/leadfinder/searches/${id}/refresh`, { method: "POST" });
        const d = (await res.json().catch(() => ({}))) as SearchResponse;
        if (!res.ok) throw new Error(d.error ?? "Refresh failed");
        mergeResponse(d);
        toast.success("Search refreshed");
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Refresh failed");
      } finally {
        setBusyId(null);
      }
    })();
  }

  function remove(id: number) {
    setBusyId(id);
    (async () => {
      try {
        const res = await fetch(`/api/leadfinder/searches/${id}`, { method: "DELETE" });
        if (!res.ok) throw new Error("Delete failed");
        setSearches((prev) => prev.filter((s) => s.id !== id));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Delete failed");
      } finally {
        setBusyId(null);
        setConfirmDel(null);
      }
    })();
  }

  function addContact(place: PlaceResult, searchQuery: string) {
    setAddingPlace(place.placeId);
    (async () => {
      try {
        const res = await fetch("/api/leadfinder/prospects", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ places: [place], searchQuery }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string; prospects?: LeadProspect[] };
        if (!res.ok) throw new Error(d.error ?? "Could not save the business");
        const prospect = d.prospects?.find((p) => p.placeId === place.placeId) ?? d.prospects?.[0];
        if (prospect) {
          onProspectsSaved(d.prospects ?? []);
          setSavedStatus((prev) => ({ ...prev, [place.placeId]: prospect.status }));
          setImportFor(prospect); // open the email/import dialog
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not save the business");
      } finally {
        setAddingPlace(null);
      }
    })();
  }

  const toggle = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });


  return (
    <div className="space-y-4">
      {/* Search box — a run auto-saves as a shared thread */}
      <form
        onSubmit={(e) => { e.preventDefault(); runSearch(); }}
        className="rounded-xl border bg-card p-4"
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={'e.g. "aesthetic clinic in Manchester"'}
            className="w-full flex-1"
          />
          <NativeSelect value={minRating} onChange={(e) => setMinRating(e.target.value)} className="w-full sm:w-36" aria-label="Minimum rating">
            {MIN_RATINGS.map((r) => (
              <NativeSelectOption key={r.value} value={r.value}>{r.label}</NativeSelectOption>
            ))}
          </NativeSelect>
          <Button type="submit" disabled={searching}>
            {searching ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SearchIcon className="size-4" />}
            Search
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Searches Google Maps and saves the results here for the whole team — re-open any time without re-scraping.
        </p>
      </form>

      {searches.length > 0 ? (
        <Label className="font-normal text-muted-foreground">
          <Checkbox checked={hideKnown} onCheckedChange={(c) => setHideKnown(c)} />
          Hide businesses we already serve
        </Label>
      ) : null}

      {searches.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          No saved searches yet. Run a search above — it&apos;s saved here for the whole team, and results already in your
          contacts are marked <span className="font-medium text-emerald-600 dark:text-emerald-400">green</span>.
        </p>
      ) : (
        <div className="space-y-3">
          {searches.map((s) => {
            const isOpen = expanded.has(s.id);
            const knownCount = s.results.filter((p) => matches[p.placeId]).length;
            const visible = hideKnown ? s.results.filter((p) => !matches[p.placeId] && !added[p.placeId]) : s.results;
            return (
              <div key={s.id} className="overflow-hidden rounded-xl border bg-card">
                {/* Thread header */}
                <div className="flex items-center gap-2 px-3 py-2.5">
                  <button type="button" onClick={() => toggle(s.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                    {isOpen ? <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />}
                    <span className="truncate font-medium">{s.query}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {s.resultCount} result{s.resultCount === 1 ? "" : "s"}
                      {knownCount > 0 ? <> · <span className="text-emerald-600 dark:text-emerald-400">{knownCount} known</span></> : null}
                    </span>
                  </button>
                  <span suppressHydrationWarning className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{relTime(s.lastRunAt)}</span>
                  <Button size="xs" variant="ghost" title="Re-scrape this search" disabled={busyId === s.id} onClick={() => refresh(s.id)}>
                    {busyId === s.id ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <RefreshCwIcon className="size-3.5" />}
                  </Button>
                  {confirmDel === s.id ? (
                    <span className="flex items-center gap-1">
                      <Button size="xs" variant="destructive" disabled={busyId === s.id} onClick={() => remove(s.id)}>Delete</Button>
                      <Button size="xs" variant="ghost" onClick={() => setConfirmDel(null)}>Cancel</Button>
                    </span>
                  ) : (
                    <Button size="xs" variant="ghost" title="Delete this saved search" onClick={() => setConfirmDel(s.id)}>
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  )}
                </div>

                {/* Results */}
                {isOpen ? (
                  visible.length === 0 ? (
                    <p className="border-t px-4 py-4 text-sm text-muted-foreground">
                      {s.resultCount === 0 ? "No businesses found for this search." : "All results here are already in your contacts."}
                    </p>
                  ) : (
                    <ul className="divide-y divide-border/60 border-t">
                      {visible.map((p) => (
                        <ResultRow
                          key={p.placeId}
                          place={p}
                          match={matches[p.placeId]}
                          addedKey={added[p.placeId]}
                          savedStatus={savedStatus[p.placeId]}
                          adding={addingPlace === p.placeId}
                          onAdd={() => addContact(p, s.query)}
                        />
                      ))}
                    </ul>
                  )
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {importFor ? (
        <ImportProspectDialog
          prospect={importFor}
          onClose={() => setImportFor(null)}
          onImported={(customerKey) => {
            setAdded((prev) => ({ ...prev, [importFor.placeId]: customerKey }));
            setSavedStatus((prev) => ({ ...prev, [importFor.placeId]: "imported" }));
            setImportFor(null);
          }}
        />
      ) : null}
    </div>
  );
}

/** One business row inside a thread: details + a customer badge or Add-contact. */
function ResultRow({
  place,
  match,
  addedKey,
  savedStatus,
  adding,
  onAdd,
}: {
  place: PlaceResult;
  match: ProspectMatch | undefined;
  addedKey: string | undefined;
  savedStatus: ProspectStatus | undefined;
  adding: boolean;
  onAdd: () => void;
}) {
  const badge = (() => {
    if (addedKey) return { key: addedKey, cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400", label: "Added ✓" };
    if (match) {
      return match.hasOrders
        ? { key: match.customerKey, cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400", label: "Customer · has orders" }
        : { key: match.customerKey, cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400", label: "Known contact" };
    }
    return null;
  })();

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 transition-colors hover:bg-muted/40">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {place.mapsUrl ? (
            <a href={place.mapsUrl} target="_blank" rel="noreferrer" title="Open in Google Maps" className="inline-flex max-w-full items-center gap-1 font-medium hover:text-primary hover:underline">
              <span className="truncate">{place.name}</span>
              <MapPinIcon className="size-3 shrink-0 text-muted-foreground" />
            </a>
          ) : (
            <span className="truncate font-medium">{place.name}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          {place.category ? <span className="truncate">{place.category}</span> : null}
          {place.address ? <span className="truncate">{place.address}</span> : null}
          {place.phone ? (
            <a href={`tel:${place.phone.replace(/\s+/g, "")}`} className="inline-flex items-center gap-1 hover:text-primary hover:underline">
              <PhoneIcon className="size-3" /> {place.phone}
            </a>
          ) : null}
          {place.website ? (
            <a href={place.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
              <span className="truncate">{shortDomain(place.website)}</span>
              <ExternalLinkIcon className="size-3" />
            </a>
          ) : null}
          {ratingText(place.rating, place.ratingCount) ? <span>{ratingText(place.rating, place.ratingCount)}</span> : null}
        </div>
      </div>
      <div className="shrink-0">
        {badge ? (
          <Link
            href={`/contacts/${encodeURIComponent(badge.key)}`}
            className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium hover:underline", badge.cls)}
          >
            <CheckIcon className="size-3" /> {badge.label}
          </Link>
        ) : savedStatus === "imported" ? (
          <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">In contacts</span>
        ) : (
          <Button size="xs" variant="outline" disabled={adding} onClick={onAdd}>
            {adding ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <UserPlusIcon className="size-3.5" />}
            Add contact
          </Button>
        )}
      </div>
    </li>
  );
}
