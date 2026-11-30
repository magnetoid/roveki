"use client";

import { useState } from "react";
import Link from "next/link";
import { MegaphoneIcon, PlusIcon, SearchIcon } from "lucide-react";
import { NewCampaignDialog } from "@/components/campaigns/new-campaign-dialog";
import { DeleteCampaignButton } from "@/components/campaigns/delete-campaign-button";
import type { CampaignStarter } from "@/lib/campaigns/starters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { channelMeta } from "@/lib/channels";
import { CAMPAIGN_STATUS_LABEL, type CampaignStatus } from "@/lib/campaigns/types";
import type { Campaign } from "@/db/schema";
import { formatCurrency, formatDateTime, formatNumber, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS_BADGE: Record<CampaignStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  scheduled: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  sending: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  sent: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  partial: "bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300",
  failed: "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300",
  canceled: "bg-muted text-muted-foreground line-through",
};

const FILTERS: { key: string; label: string; match: (c: Campaign) => boolean }[] = [
  { key: "all", label: "All", match: () => true },
  { key: "draft", label: "Drafts", match: (c) => c.status === "draft" },
  { key: "live", label: "Scheduled & sending", match: (c) => c.status === "scheduled" || c.status === "sending" },
  { key: "done", label: "Finished", match: (c) => ["sent", "partial", "failed", "canceled"].includes(c.status) },
];

export function CampaignsList({ campaigns, starters, revenueByCampaign }: { campaigns: Campaign[]; starters?: CampaignStarter[]; revenueByCampaign?: Record<number, { revenue: string; orders: number }> }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [newOpen, setNewOpen] = useState(false);

  const needle = q.trim().toLowerCase();
  const active = FILTERS.find((f) => f.key === filter) ?? FILTERS[0];
  const visible = campaigns.filter(
    (c) => active.match(c) && (!needle || c.name.toLowerCase().includes(needle) || (c.segmentName ?? "").toLowerCase().includes(needle)),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search campaigns…" className="w-56 pl-8" />
        </div>
        <div className="flex gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={cn(
                "rounded-md border px-2.5 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                filter === f.key ? "border-primary bg-primary/5" : "border-border text-muted-foreground hover:bg-muted/50",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <Button size="sm" className="ml-auto" onClick={() => setNewOpen(true)}>
          <PlusIcon className="size-4" /> New campaign
        </Button>
      </div>

      <NewCampaignDialog open={newOpen} onClose={() => setNewOpen(false)} starters={starters} />

      {visible.length === 0 ? (
        <EmptyState
          icon={MegaphoneIcon}
          title={campaigns.length === 0 ? "No campaigns yet" : "Nothing matches"}
          description={
            campaigns.length === 0
              ? "Send a one-off broadcast to a segment — an offer, a heads-up, a newsletter — over email, SMS or WhatsApp."
              : "Try a different search or filter."
          }
          action={
            campaigns.length === 0 ? (
              <Button size="sm" onClick={() => setNewOpen(true)}>
                <PlusIcon className="size-4" /> Create your first campaign
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-3">
          {visible.map((c) => {
            const meta = channelMeta(c.channel);
            const done = c.sentCount + c.failedCount + c.skippedCount;
            const progress = c.recipientCount > 0 ? Math.round((done / c.recipientCount) * 100) : 0;
            return (
              <div
                key={c.id}
                className="group relative flex items-start gap-2 rounded-xl border bg-card p-4 transition-colors hover:bg-accent/40"
              >
                <Link
                  href={c.status === "draft" ? `/campaigns/${c.id}/build` : `/campaigns/${c.id}`}
                  className="min-w-0 flex-1"
                >
                <div className="flex flex-wrap items-center gap-2">
                  <meta.Icon className={cn("size-4", meta.accent)} />
                  <span className="font-medium group-hover:underline">{c.name}</span>
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_BADGE[c.status])}>
                    {CAMPAIGN_STATUS_LABEL[c.status]}
                  </span>
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", meta.badge)}>{meta.label}</span>
                  <span suppressHydrationWarning className="ml-auto text-xs text-muted-foreground">
                    {c.status === "scheduled" && c.scheduledAt
                      ? `sends ${formatDateTime(c.scheduledAt)}`
                      : c.completedAt
                        ? `finished ${formatRelative(c.completedAt)}`
                        : c.createdAt
                          ? `created ${formatRelative(c.createdAt)}`
                          : null}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                  {c.segmentName ? <span>Audience: {c.segmentName}</span> : <span>No audience yet</span>}
                  {c.recipientCount > 0 ? (
                    <>
                      <span>
                        {formatNumber(c.sentCount)} sent
                        {c.failedCount > 0 ? ` · ${formatNumber(c.failedCount)} failed` : ""}
                        {c.skippedCount > 0 ? ` · ${formatNumber(c.skippedCount)} skipped` : ""} of {formatNumber(c.recipientCount)}
                      </span>
                      {c.channel === "email" && c.sentCount > 0 && (c.openCount > 0 || c.clickCount > 0) ? (
                        <span className="text-violet-600 dark:text-violet-400">
                          {Math.round((c.openCount / c.sentCount) * 100)}% opened · {Math.round((c.clickCount / c.sentCount) * 100)}% clicked
                        </span>
                      ) : null}
                      {revenueByCampaign?.[c.id] ? (
                        <span className="font-medium text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(revenueByCampaign[c.id].revenue)} · {formatNumber(revenueByCampaign[c.id].orders)}{" "}
                          {revenueByCampaign[c.id].orders === 1 ? "order" : "orders"}
                        </span>
                      ) : null}
                      {["sending", "scheduled"].includes(c.status) ? (
                        <span className="flex min-w-32 flex-1 items-center gap-2">
                          <span className="h-1.5 max-w-48 flex-1 overflow-hidden rounded-full bg-muted">
                            <span className="block h-full rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} />
                          </span>
                          {progress}%
                        </span>
                      ) : null}
                    </>
                  ) : null}
                </div>
                </Link>
                {c.status === "draft" || c.status === "canceled" ? (
                  <DeleteCampaignButton id={c.id} name={c.name} />
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
