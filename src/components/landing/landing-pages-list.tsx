"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  RiAddLine,
  RiGlobalLine,
  RiFileCopyLine,
  RiPaletteLine,
  RiDeleteBinLine,
  RiExternalLinkLine,
  RiLoader4Line,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatNumber, formatRelative } from "@/lib/format";
import type { LandingStatus } from "@/lib/landing/types";
import { cn } from "@/lib/utils";

export interface LandingRow {
  id: number;
  name: string;
  slug: string;
  status: LandingStatus;
  viewCount: number;
  submissionCount: number;
  hasDesign: boolean;
  updatedAt: string | null;
}

const STATUS_BADGE: Record<LandingStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  published: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  archived: "bg-muted text-muted-foreground line-through",
};

export function LandingPagesList({
  initial,
  publicBase,
  canManage,
}: {
  initial: LandingRow[];
  publicBase: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<number | "new" | null>(null);
  const [deleting, setDeleting] = useState<LandingRow | null>(null);

  async function create() {
    setBusy("new");
    try {
      const res = await fetch("/api/landing-pages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Untitled page" }),
      });
      const d = (await res.json().catch(() => ({}))) as { id?: number; error?: string };
      if (res.ok && d.id) router.push(`/landing-pages/${d.id}/build`);
      else toast.error(d.error ?? "Could not create the page");
    } finally {
      setBusy(null);
    }
  }

  async function act(id: number, url: string, ok: string) {
    setBusy(id);
    try {
      const res = await fetch(url, { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { error?: string; id?: number };
      if (!res.ok) {
        toast.error(d.error ?? "Action failed");
        return;
      }
      toast.success(ok);
      if (url.endsWith("/duplicate") && d.id) router.push(`/landing-pages/${d.id}`);
      else router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function del() {
    if (!deleting) return;
    setBusy(deleting.id);
    try {
      const res = await fetch(`/api/landing-pages/${deleting.id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error("Delete failed");
        return;
      }
      toast.success("Page deleted (its captured leads are kept)");
      setDeleting(null);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  if (initial.length === 0) {
    return (
      <EmptyState
        icon={RiGlobalLine}
        title="No landing pages yet"
        description="Create a page, design it, and publish it to a public URL to start capturing leads."
        action={
          <Button onClick={create} disabled={busy !== null}>
            {busy === "new" ? <RiLoader4Line className="size-4 animate-spin" /> : <RiAddLine className="size-4" />} New page
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button onClick={create} disabled={busy !== null}>
          {busy === "new" ? <RiLoader4Line className="size-4 animate-spin" /> : <RiAddLine className="size-4" />} New page
        </Button>
      </div>
      <div className="grid gap-3">
        {initial.map((p) => {
          const url = `${publicBase}/p/${p.slug}`;
          const conv = p.viewCount > 0 ? `${Math.round((p.submissionCount / p.viewCount) * 100)}%` : "—";
          return (
            <div key={p.id} className="rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <RiGlobalLine className="size-4 text-muted-foreground" />
                <Link href={p.status === "published" ? `/landing-pages/${p.id}` : `/landing-pages/${p.id}/build`} className="font-medium hover:underline">
                  {p.name}
                </Link>
                <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium capitalize", STATUS_BADGE[p.status])}>{p.status}</span>
                <span suppressHydrationWarning className="ml-auto text-xs text-muted-foreground">
                  {p.updatedAt ? `edited ${formatRelative(p.updatedAt)}` : null}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                {p.status === "published" ? (
                  <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono hover:text-foreground">
                    /p/{p.slug} <RiExternalLinkLine className="size-3" />
                  </a>
                ) : (
                  <span className="font-mono">/p/{p.slug}</span>
                )}
                <span>{formatNumber(p.viewCount)} views</span>
                <span>{formatNumber(p.submissionCount)} leads</span>
                <span className="text-emerald-600 dark:text-emerald-400">{conv} conversion</span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" render={<Link href={p.status === "published" ? `/landing-pages/${p.id}/design` : `/landing-pages/${p.id}/build`} />}>
                  <RiPaletteLine className="size-3.5" /> {p.status === "published" ? "Design" : "Open builder"}
                </Button>
                {p.status === "published" ? (
                  <button
                    onClick={() => navigator.clipboard.writeText(url).then(() => toast.success("Public URL copied"))}
                    className="inline-flex h-7 items-center gap-1 rounded-md border bg-background px-2.5 text-xs font-medium hover:bg-muted"
                  >
                    <RiFileCopyLine className="size-3.5" /> Copy URL
                  </button>
                ) : null}
                {canManage && p.status !== "published" ? (
                  <Button size="sm" onClick={() => act(p.id, `/api/landing-pages/${p.id}/publish`, "Published")} disabled={busy !== null || !p.hasDesign}>
                    Publish
                  </Button>
                ) : null}
                {canManage && p.status === "published" ? (
                  <Button size="sm" variant="outline" onClick={() => act(p.id, `/api/landing-pages/${p.id}/publish`, "Unpublished")} disabled={busy !== null}>
                    Unpublish
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => act(p.id, `/api/landing-pages/${p.id}/duplicate`, "Duplicated")} disabled={busy !== null}>
                  <RiFileCopyLine className="size-3.5" /> Duplicate
                </Button>
                {canManage ? (
                  <Button size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10" onClick={() => setDeleting(p)} disabled={busy !== null}>
                    <RiDeleteBinLine className="size-3.5" /> Delete
                  </Button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this landing page?"
        description="The page is removed and its public URL stops working. Leads it already captured are kept in your contacts."
        confirmLabel="Delete"
        destructive
        onConfirm={del}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
