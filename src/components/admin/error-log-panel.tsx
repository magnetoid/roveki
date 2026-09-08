"use client";

import { useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import {
  RiBugLine,
  RiCheckLine,
  RiCloseLine,
  RiUser3Line,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiGlobalLine,
  RiSearchLine,
  RiTimeLine,
} from "@/lib/icons/remix-shim";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AreaChart } from "@/components/tremor/area-chart";
import { CopyButton } from "@/components/ui/copy-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export interface ErrorBreadcrumb {
  t: number;
  type: string;
  msg: string;
}

export interface ErrorLogItem {
  id: number;
  source: string;
  level: string;
  message: string;
  stack: string | null;
  page: string | null;
  method: string | null;
  userAgent: string | null;
  meta: unknown;
  requestId: string | null;
  breadcrumbs: ErrorBreadcrumb[] | null;
  firstRelease: string | null;
  lastRelease: string | null;
  count: number;
  status: string;
  firstSeenAt: string | Date | null;
  lastSeenAt: string | Date | null;
  reporter: string | null;
}

const SOURCE_META: Record<string, { label: string; Icon: typeof RiBugLine; cls: string }> = {
  server: { label: "Server", Icon: RiErrorWarningLine, cls: "bg-rose-500/10 text-rose-700 dark:text-rose-400" },
  console: { label: "Console", Icon: RiBugLine, cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  cron: { label: "Cron", Icon: RiTimeLine, cls: "bg-violet-500/10 text-violet-700 dark:text-violet-400" },
  client: { label: "Browser", Icon: RiGlobalLine, cls: "bg-sky-500/10 text-sky-700 dark:text-sky-400" },
};

const STATUS_META: Record<string, { label: string; cls: string }> = {
  new: { label: "New", cls: "bg-red-500/15 text-red-700 dark:text-red-400" },
  seen: { label: "Seen", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  resolved: { label: "Resolved", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
};

const CRUMB_META: Record<string, string> = {
  nav: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  click: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  fetch: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
  console: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
};

const SOURCE_FILTERS = ["server", "console", "cron", "client"] as const;

const crumbTime = (t: number) => {
  try {
    return t > 0 ? new Date(t).toLocaleTimeString("en-GB", { hour12: false }) : "—";
  } catch {
    return "—";
  }
};

export function ErrorLogPanel({
  items,
  statusCounts,
  sourceCounts,
  fatalCount,
  trend,
  activeStatus,
  activeSource,
  activeLevel,
  activeQ,
}: {
  items: ErrorLogItem[];
  statusCounts: { status: string; n: number }[];
  sourceCounts: { source: string; n: number }[];
  fatalCount: number;
  trend: { x: string; y: number }[];
  activeStatus: string | null;
  activeSource: string | null;
  activeLevel: string | null;
  activeQ: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [busy, setBusy] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  const statusN = (s: string) => statusCounts.find((c) => c.status === s)?.n ?? 0;
  const sourceN = (s: string) => sourceCounts.find((c) => c.source === s)?.n ?? 0;
  const total = statusCounts.reduce((a, c) => a + c.n, 0);

  /** Build a filtered URL, toggling the given key off when it's already active. */
  function filterHref(key: "status" | "source" | "level", value: string | null): string {
    const params = new URLSearchParams(searchParams.toString());
    if (value === null || params.get(key) === value) params.delete(key);
    else params.set(key, value);
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }

  function submitSearch(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = new FormData(e.currentTarget).get("q");
    const params = new URLSearchParams(searchParams.toString());
    const text = String(value ?? "").trim();
    if (text) params.set("q", text);
    else params.delete("q");
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  async function setStatus(id: number, status: string) {
    setBusy(id);
    try {
      const res = await fetch(`/api/errors/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("Update failed");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(null);
    }
  }

  async function del(id: number) {
    setBusy(id);
    try {
      const res = await fetch(`/api/errors/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      toast.success("Error deleted");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(null);
    }
  }

  async function bulk(action: "seen_all" | "purge_resolved") {
    setBulkBusy(true);
    try {
      const res = await fetch("/api/errors/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const d = (await res.json().catch(() => ({}))) as { updated?: number; deleted?: number; error?: string };
      if (!res.ok) throw new Error(d.error ?? "Action failed");
      toast.success(action === "seen_all" ? `Marked ${d.updated ?? 0} seen` : `Cleared ${d.deleted ?? 0} resolved`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBulkBusy(false);
    }
  }

  const chip = (active: boolean) =>
    cn(
      "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
      active ? "border-primary/50 bg-primary/5 text-foreground" : "text-muted-foreground hover:bg-muted",
    );

  return (
    <div className="space-y-4">
      {/* 30-day activity trend — distinct errors last seen per day. */}
      {trend.length > 1 ? (
        <div className="rounded-lg border bg-card p-4">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-medium">Errors active per day</span>
            <span className="text-xs text-muted-foreground">last 30 days</span>
          </div>
          <AreaChart data={trend} height={120} color="var(--destructive)" />
        </div>
      ) : null}

      {/* Search + filter + bulk-action bar */}
      <form onSubmit={submitSearch} className="flex items-center gap-2">
        <div className="relative flex-1">
          <RiSearchLine className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            name="q"
            defaultValue={activeQ ?? ""}
            placeholder="Search error messages…"
            className="h-9 w-full rounded-md border bg-background pl-8 pr-3 text-sm outline-none transition-colors focus:border-ring"
          />
        </div>
        <button type="submit" className="h-9 rounded-md border px-3 text-sm text-muted-foreground transition-colors hover:bg-muted">
          Search
        </button>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={pathname} className={chip(!activeStatus && !activeSource && !activeLevel && !activeQ)}>
          All <span className="tabular-nums text-muted-foreground">{total}</span>
        </Link>
        {(["new", "seen", "resolved"] as const).map((s) => (
          <Link key={s} href={filterHref("status", s)} className={chip(activeStatus === s)}>
            {STATUS_META[s].label} <span className="tabular-nums text-muted-foreground">{statusN(s)}</span>
          </Link>
        ))}
        <span className="mx-1 h-4 w-px bg-border" />
        {SOURCE_FILTERS.map((s) => (
          <Link key={s} href={filterHref("source", s)} className={chip(activeSource === s)}>
            {SOURCE_META[s].label} <span className="tabular-nums text-muted-foreground">{sourceN(s)}</span>
          </Link>
        ))}
        <span className="mx-1 h-4 w-px bg-border" />
        <Link href={filterHref("level", "fatal")} className={chip(activeLevel === "fatal")}>
          Fatal <span className="tabular-nums text-muted-foreground">{fatalCount}</span>
        </Link>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => bulk("seen_all")}
            disabled={bulkBusy || statusN("new") === 0}
            className="rounded-md border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted disabled:opacity-40"
          >
            Mark all seen
          </button>
          <button
            type="button"
            onClick={() => setConfirmPurge(true)}
            disabled={bulkBusy || statusN("resolved") === 0}
            className="rounded-md border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted disabled:opacity-40"
          >
            Clear resolved
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          {activeStatus || activeSource || activeLevel || activeQ
            ? "No errors match this filter."
            : "No errors logged — all quiet."}
        </p>
      ) : (
        <div className="space-y-2">
          {items.map((e) => {
            const src = SOURCE_META[e.source] ?? SOURCE_META.server;
            const st = STATUS_META[e.status] ?? STATUS_META.new;
            const isOpen = expanded === e.id;
            return (
              <div
                key={e.id}
                className={cn("rounded-lg border bg-card p-3.5", e.status === "resolved" && "opacity-70")}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", src.cls)}>
                    <src.Icon className="size-3" /> {src.label}
                  </span>
                  {e.level === "fatal" ? (
                    <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-700 dark:text-red-400">
                      Fatal
                    </span>
                  ) : null}
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", st.cls)}>{st.label}</span>
                  {e.count > 1 ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums">
                      ×{e.count}
                    </span>
                  ) : null}
                  {e.page ? (
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {e.method ? `${e.method} ` : ""}
                      {e.page}
                    </span>
                  ) : null}
                  <span suppressHydrationWarning className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <RiTimeLine className="size-3" /> {formatDateTime(e.lastSeenAt)}
                  </span>
                  <div className="ml-auto flex items-center gap-1">
                    {e.status !== "resolved" ? (
                      <button
                        type="button"
                        title="Mark resolved"
                        disabled={busy === e.id}
                        onClick={() => setStatus(e.id, "resolved")}
                        className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-emerald-600 disabled:opacity-40"
                      >
                        <RiCheckLine className="size-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        title="Reopen"
                        disabled={busy === e.id}
                        onClick={() => setStatus(e.id, "new")}
                        className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-40"
                      >
                        <RiCloseLine className="size-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      title="Delete"
                      disabled={busy === e.id}
                      onClick={() => setConfirmDelete(e.id)}
                      className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-rose-600 disabled:opacity-40"
                    >
                      <RiDeleteBinLine className="size-4" />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setExpanded(isOpen ? null : e.id)}
                  className="mt-2 block w-full text-left"
                >
                  <p className={cn("break-words font-mono text-[13px] leading-relaxed", !isOpen && "line-clamp-2")}>
                    {e.message}
                  </p>
                </button>

                {isOpen ? (
                  <div className="mt-2 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
                      <span>
                        First seen <span suppressHydrationWarning>{formatDateTime(e.firstSeenAt)}</span>
                      </span>
                      {e.firstRelease ? (
                        <span title="App release when this error first appeared / most recently occurred">
                          Release {e.firstRelease}
                          {e.lastRelease && e.lastRelease !== e.firstRelease ? ` → ${e.lastRelease}` : ""}
                        </span>
                      ) : null}
                      {e.reporter ? (
                        <span className="inline-flex items-center gap-1">
                          <RiUser3Line className="size-3" /> {e.reporter}
                        </span>
                      ) : null}
                      {e.requestId ? (
                        <span className="inline-flex items-center gap-1">
                          <span className="font-mono">rid {e.requestId}</span>
                          <CopyButton text={e.requestId} label="Copy" />
                        </span>
                      ) : null}
                    </div>

                    {e.breadcrumbs && e.breadcrumbs.length > 0 ? (
                      <div className="rounded-md border bg-muted/40 p-2">
                        <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                          What led up to it — last {e.breadcrumbs.length} events
                        </div>
                        <ol className="space-y-1">
                          {e.breadcrumbs.map((c, i) => (
                            <li key={i} className="flex items-baseline gap-2 font-mono text-[11px] leading-relaxed">
                              <span className="shrink-0 tabular-nums text-muted-foreground">{crumbTime(c.t)}</span>
                              <span
                                className={cn(
                                  "shrink-0 rounded px-1 py-px text-[10px] font-medium",
                                  CRUMB_META[c.type] ?? "bg-muted text-muted-foreground",
                                )}
                              >
                                {c.type}
                              </span>
                              <span className="break-all">{c.msg}</span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    ) : null}

                    {e.stack ? (
                      <pre className="max-h-72 overflow-auto rounded-md border bg-muted/40 p-2 text-[11px] leading-relaxed">
                        {e.stack}
                      </pre>
                    ) : null}
                    {e.meta && Object.keys(e.meta as object).length > 0 ? (
                      <pre className="overflow-auto rounded-md border bg-muted/40 p-2 text-[11px] leading-relaxed">
                        {JSON.stringify(e.meta, null, 2)}
                      </pre>
                    ) : null}
                    {e.userAgent ? <p className="text-[11px] text-muted-foreground">{e.userAgent}</p> : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={confirmPurge}
        title="Clear resolved errors?"
        description="Permanently deletes every error marked resolved. This can't be undone."
        confirmLabel="Clear resolved"
        destructive
        onConfirm={async () => {
          await bulk("purge_resolved");
          setConfirmPurge(false);
        }}
        onClose={() => setConfirmPurge(false)}
      />
      <ConfirmDialog
        open={confirmDelete !== null}
        title="Delete this error?"
        description="Permanently removes this log entry. This can't be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (confirmDelete !== null) await del(confirmDelete);
          setConfirmDelete(null);
        }}
        onClose={() => setConfirmDelete(null)}
      />
    </div>
  );
}
