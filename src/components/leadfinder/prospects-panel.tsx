"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  RiArrowGoBackLine,
  RiArrowRightLine,
  RiCloseCircleLine,
  RiDeleteBinLine,
  RiExternalLinkLine,
  RiLoader4Line,
  RiMapPinLine,
  RiPhoneLine,
  RiSparkling2Line,
  RiUserAddLine,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { LeadProspect } from "@/db/schema";
import type { ProspectStatus } from "@/lib/leadfinder/types";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { StatusBadge, ratingText, shortDomain } from "./shared";
import { ImportProspectDialog } from "./import-prospect-dialog";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "new", label: "New" },
  { id: "imported", label: "Imported" },
  { id: "dismissed", label: "Dismissed" },
] as const;

type Filter = (typeof FILTERS)[number]["id"];

const SOCIAL_LABELS: Array<[key: "facebook" | "instagram" | "linkedin" | "twitter", label: string]> = [
  ["facebook", "Facebook"],
  ["instagram", "Instagram"],
  ["linkedin", "LinkedIn"],
  ["twitter", "X"],
];

export function ProspectsPanel({
  prospects,
  onUpdate,
  onRemove,
}: {
  prospects: LeadProspect[];
  onUpdate: (p: LeadProspect) => void;
  onRemove: (id: number) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [enrichingId, setEnrichingId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [importing, setImporting] = useState<LeadProspect | null>(null);
  const [deleting, setDeleting] = useState<LeadProspect | null>(null);

  const filtered = filter === "all" ? prospects : prospects.filter((p) => p.status === filter);

  async function enrich(p: LeadProspect) {
    setEnrichingId(p.id);
    try {
      const res = await fetch(`/api/leadfinder/prospects/${p.id}/enrich`, { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { error?: string; prospect?: LeadProspect };
      if (!res.ok || !d.prospect) throw new Error(d.error ?? "Enrichment failed");
      onUpdate(d.prospect);
      const n = d.prospect.emails?.length ?? 0;
      toast.success(n > 0 ? `${n} email${n === 1 ? "" : "s"} found` : "Enriched — no emails found");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Enrichment failed");
    } finally {
      setEnrichingId(null);
    }
  }

  async function setStatus(p: LeadProspect, status: "new" | "dismissed") {
    setBusyId(p.id);
    try {
      const res = await fetch(`/api/leadfinder/prospects/${p.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string; prospect?: LeadProspect };
      if (!res.ok || !d.prospect) throw new Error(d.error ?? "Could not update the prospect");
      onUpdate(d.prospect);
      toast.success(status === "dismissed" ? "Prospect dismissed" : "Prospect restored");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update the prospect");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(p: LeadProspect) {
    setBusyId(p.id);
    try {
      const res = await fetch(`/api/leadfinder/prospects/${p.id}`, { method: "DELETE" });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Could not delete the prospect");
      onRemove(p.id);
      toast.success("Prospect deleted");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete the prospect");
    } finally {
      setBusyId(null);
    }
  }

  function copyEmail(value: string) {
    navigator.clipboard
      .writeText(value)
      .then(() => toast.success("Email copied"))
      .catch(() => toast.error("Could not copy the email"));
  }

  const count = (s: ProspectStatus) => prospects.filter((p) => p.status === s).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
              filter === f.id ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/50",
            )}
          >
            {f.label}
            {f.id !== "all" ? ` (${count(f.id)})` : ` (${prospects.length})`}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          {prospects.length === 0
            ? "No prospects yet — run a search and save the businesses worth chasing."
            : "No prospects with this status."}
        </p>
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {filtered.map((p) => {
            const socials = p.enrichment?.socials;
            const ch = p.enrichment?.companiesHouse;
            const enriching = enrichingId === p.id;
            const busy = busyId === p.id;
            return (
              <div key={p.id} className="flex flex-col gap-3 p-4 text-sm sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{p.name}</span>
                    {p.category ? <span className="text-xs text-muted-foreground">{p.category}</span> : null}
                    {ratingText(p.rating, p.ratingCount) ? (
                      <span className="text-xs text-muted-foreground">{ratingText(p.rating, p.ratingCount)}</span>
                    ) : null}
                    <StatusBadge status={p.status} />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {p.mapsUrl ? (
                      <a
                        href={p.mapsUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="Open in Google Maps"
                        className="inline-flex items-center gap-1 hover:text-primary hover:underline"
                      >
                        <RiMapPinLine className="size-3 shrink-0" /> {p.address ?? "Map"}
                      </a>
                    ) : p.address ? (
                      <span>{p.address}</span>
                    ) : null}
                    {p.phone ? (
                      <a
                        href={`tel:${p.phone.replace(/\s+/g, "")}`}
                        className="inline-flex items-center gap-1 hover:text-primary hover:underline"
                      >
                        <RiPhoneLine className="size-3 shrink-0" /> {p.phone}
                      </a>
                    ) : null}
                    {p.website ? (
                      <a
                        href={p.website}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        {shortDomain(p.website)}
                        <RiExternalLinkLine className="size-3" />
                      </a>
                    ) : null}
                    {p.status === "imported" && p.customerKey ? (
                      <Link
                        href={`/contacts/${encodeURIComponent(p.customerKey)}`}
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                      >
                        View contact <RiArrowRightLine className="size-3 shrink-0" />
                      </Link>
                    ) : null}
                  </div>

                  {p.searchQuery ? (
                    <div className="text-xs text-muted-foreground italic">found via “{p.searchQuery}”</div>
                  ) : null}

                  {p.emails.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {p.emails.map((e) => (
                        <button
                          key={e.value}
                          type="button"
                          onClick={() => copyEmail(e.value)}
                          title="Click to copy"
                          className="inline-flex items-center gap-1 rounded-full border bg-background px-2 py-0.5 text-xs transition-colors hover:bg-muted"
                        >
                          <span className="font-medium">{e.value}</span>
                          <span className="text-muted-foreground">
                            {e.source === "hunter" ? "hunter" : "site"}
                            {typeof e.confidence === "number" ? ` · ${e.confidence}%` : ""}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {socials || ch || p.enrichedAt ? (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs text-muted-foreground">
                      {socials
                        ? SOCIAL_LABELS.filter(([key]) => socials[key]).map(([key, label]) => (
                            <a
                              key={key}
                              href={socials[key]}
                              target="_blank"
                              rel="noreferrer"
                              className="text-primary hover:underline"
                            >
                              {label}
                            </a>
                          ))
                        : null}
                      {ch ? (
                        <span>
                          Ltd: {ch.title} · {ch.companyNumber}
                          {ch.status ? ` · ${ch.status}` : ""}
                        </span>
                      ) : null}
                      {p.enrichedAt ? <span>Enriched {formatDate(p.enrichedAt)}</span> : null}
                    </div>
                  ) : null}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <Button size="sm" variant="outline" disabled={enriching || busy} onClick={() => enrich(p)}>
                    {enriching ? (
                      <RiLoader4Line className="size-3.5 animate-spin" />
                    ) : (
                      <RiSparkling2Line className="size-3.5" />
                    )}
                    Enrich
                  </Button>
                  {p.status !== "imported" ? (
                    <Button size="sm" disabled={enriching || busy} onClick={() => setImporting(p)}>
                      <RiUserAddLine className="size-3.5" /> Import
                    </Button>
                  ) : null}
                  {p.status === "dismissed" ? (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus(p, "new")}>
                      <RiArrowGoBackLine className="size-3.5" /> Restore
                    </Button>
                  ) : p.status === "new" ? (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus(p, "dismissed")}>
                      <RiCloseCircleLine className="size-3.5" /> Dismiss
                    </Button>
                  ) : null}
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setDeleting(p)}
                    aria-label={`Delete ${p.name}`}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <RiDeleteBinLine className="size-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete "${deleting?.name ?? ""}" from prospects?`}
        description="This cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (deleting) await remove(deleting);
        }}
        onClose={() => setDeleting(null)}
      />

      {importing ? (
        <ImportProspectDialog
          prospect={importing}
          onClose={() => setImporting(null)}
          onImported={(customerKey) => {
            onUpdate({ ...importing, status: "imported", customerKey });
            setImporting(null);
          }}
        />
      ) : null}
    </div>
  );
}
