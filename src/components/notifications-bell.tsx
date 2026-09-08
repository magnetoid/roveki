"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { readClientPrefs, playNotifyBlip } from "@/lib/user/client-prefs";
import {
  RiNotification3Line,
  RiCloseLine,
  RiShoppingBagLine,
  RiStickyNoteLine,
  RiListCheck2,
  RiChat1Line,
  RiCircleLine,
  RiArrowDownSLine,
} from "@/lib/icons/remix-shim";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

interface NotificationItem {
  id: number;
  type: string;
  title: string;
  body: string | null;
  href: string | null;
  readAt: string | null;
  createdAt: string | null;
}
interface ActivityItem {
  kind: string;
  title: string;
  detail: string | null;
  ts: string | Date;
}

const POLL_MS = 60_000;
const ACT_ICON: Record<string, typeof RiCircleLine> = {
  order: RiShoppingBagLine,
  note: RiStickyNoteLine,
  task: RiListCheck2,
  message: RiChat1Line,
};

/**
 * Top-bar notifications trigger that opens a RIGHT drawer combining the user's
 * notifications and the app-wide recent-activity feed. Plain-React (state +
 * portal + CSS transition) rather than base-ui, which doesn't behave reliably
 * for overlays here. Notifications poll every 60s; activity loads on open and is
 * scoped server-side to the caller's mailbox visibility.
 */
export function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  // Collapsible sections within the drawer.
  const [showNotifs, setShowNotifs] = useState(true);
  const [showActivity, setShowActivity] = useState(true);
  // Highest notification id we've already surfaced — lets us fire a toast/sound
  // only for genuinely NEW notifications (not the ones present on first load).
  const seenMax = useRef<number | null>(null);

  // Client-only flag for the portal (false on the server, true once mounted).
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications?limit=15", { cache: "no-store" });
      if (!res.ok) return;
      const d = (await res.json().catch(() => ({}))) as { notifications?: NotificationItem[]; unread?: number };
      const list = d.notifications ?? [];
      setItems(list);
      setUnread(d.unread ?? 0);

      // Alert on new arrivals per the user's notification preferences (mirrored to
      // localStorage). Baseline is set silently on the first poll.
      const maxId = list.reduce((m, n) => Math.max(m, n.id), 0);
      if (seenMax.current === null) {
        seenMax.current = maxId;
      } else if (maxId > seenMax.current) {
        const prev = seenMax.current;
        const newest = list.find((n) => n.id > prev);
        const p = readClientPrefs();
        if (p.notifyToast && newest) toast(newest.title, { description: newest.body ?? undefined });
        if (p.notifySound) playNotifyBlip();
        seenMax.current = maxId;
      }
    } catch {
      // Polling is best-effort; keep the previous state on network errors.
    }
  }, []);

  const loadActivity = useCallback(async () => {
    setActivityLoading(true);
    try {
      const res = await fetch("/api/activity", { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json().catch(() => ({}))) as { items?: ActivityItem[] };
        setActivity(d.items ?? []);
      }
    } catch {
      // best-effort
    } finally {
      setActivityLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(load, 0); // defer so no state update runs in the effect body
    const t = setInterval(load, POLL_MS);
    return () => {
      clearTimeout(id);
      clearInterval(t);
    };
  }, [load]);

  // Load the activity feed each time the drawer opens (deferred so no state
  // update runs synchronously in the effect body).
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(loadActivity, 0);
    return () => clearTimeout(id);
  }, [open, loadActivity]);

  // Close on Escape while open.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  async function markRead(ids: number[] | "all") {
    try {
      await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(ids === "all" ? { all: true } : { ids }),
      });
    } catch {
      // best-effort
    }
    load();
  }

  function markLocalRead(n: NotificationItem) {
    if (n.readAt) return;
    setItems((prev) => prev.map((i) => (i.id === n.id ? { ...i, readAt: new Date().toISOString() } : i)));
    setUnread((u) => Math.max(0, u - 1));
    void markRead([n.id]);
  }

  // Expand/collapse an item to reveal its full detail; marks it read on first open.
  function toggleItem(n: NotificationItem) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(n.id)) next.delete(n.id);
      else next.add(n.id);
      return next;
    });
    markLocalRead(n);
  }

  // Follow a notification's link (closes the drawer + marks it read).
  function openLink(n: NotificationItem) {
    setOpen(false);
    markLocalRead(n);
  }

  async function remove(ids: number[] | "all") {
    if (ids === "all") {
      setItems([]);
      setUnread(0);
    } else {
      setItems((prev) => prev.filter((i) => !ids.includes(i.id)));
    }
    try {
      const res = await fetch("/api/notifications", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(ids === "all" ? { all: true } : { ids }),
      });
      if (!res.ok) throw new Error();
    } catch {
      // The reload below will resurrect the optimistically-removed rows —
      // explain the reappearance instead of leaving it a silent mystery.
      toast.error("Couldn't dismiss — try again.");
    }
    load();
  }

  const drawer = (
    <div className={cn("fixed inset-0 z-[60]", open ? "" : "pointer-events-none")} aria-hidden={!open}>
      <div
        className={cn(
          "absolute inset-0 bg-black/50 transition-opacity duration-200",
          open ? "animate-fade opacity-100" : "opacity-0",
        )}
        onClick={() => setOpen(false)}
      />
      <div
        role="dialog"
        aria-label="Notifications and activity"
        className={cn(
          "absolute inset-y-0 right-0 flex w-full max-w-lg flex-col border-l bg-popover text-popover-foreground shadow-xl transition-transform duration-200 ease-in-out",
          open ? "translate-x-0" : "translate-x-full",
        )}
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <button
            type="button"
            onClick={() => setShowNotifs((s) => !s)}
            aria-expanded={showNotifs}
            className="flex items-center gap-1 text-base font-semibold outline-none"
          >
            <RiArrowDownSLine className={cn("size-4 text-muted-foreground transition-transform", showNotifs ? "" : "-rotate-90")} />
            Notifications
            {unread > 0 ? (
              <span className="ml-1 inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                {unread}
              </span>
            ) : null}
          </button>
          <div className="flex items-center gap-3">
            {unread > 0 ? (
              <button
                type="button"
                onClick={() => markRead("all")}
                className="text-xs text-muted-foreground transition-colors hover:text-foreground hover:underline"
              >
                Mark all read
              </button>
            ) : null}
            {items.length > 0 ? (
              <button
                type="button"
                onClick={() => remove("all")}
                className="text-xs text-muted-foreground transition-colors hover:text-destructive hover:underline"
              >
                Clear all
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="flex size-7 items-center justify-center rounded-md transition-colors hover:bg-accent"
            >
              <RiCloseLine className="size-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {showNotifs ? (
          <div className="p-2">
            {items.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">No notifications yet.</p>
            ) : (
              items.map((n) => {
                const isOpen = expanded.has(n.id);
                return (
                  <div key={n.id} className="rounded-md transition-colors hover:bg-accent">
                    <div className="flex items-start">
                      <button
                        type="button"
                        onClick={() => toggleItem(n)}
                        aria-expanded={isOpen}
                        className="flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none focus-visible:bg-accent"
                      >
                        <span className="mt-1.5 flex size-1.5 shrink-0 rounded-full" aria-hidden>
                          <span className={cn("size-1.5 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={cn("block text-sm", !n.readAt && "font-medium", !isOpen && "truncate")}>
                            {n.title}
                          </span>
                          {n.body ? (
                            <span
                              className={cn(
                                "block text-xs text-muted-foreground",
                                isOpen ? "whitespace-pre-wrap" : "truncate",
                              )}
                            >
                              {n.body}
                            </span>
                          ) : null}
                          <span suppressHydrationWarning className="block text-xs text-muted-foreground/80">{formatRelative(n.createdAt)}</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => remove([n.id])}
                        aria-label="Remove notification"
                        className="mr-1 mt-1 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-background hover:text-destructive"
                      >
                        <RiCloseLine className="size-3.5" />
                      </button>
                    </div>
                    {isOpen && n.href ? (
                      <div className="px-2 pb-2 pl-[1.375rem]">
                        <Link
                          href={n.href}
                          onClick={() => openLink(n)}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          View →
                        </Link>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
          ) : null}

          <div className="border-t">
            <button
              type="button"
              onClick={() => setShowActivity((s) => !s)}
              aria-expanded={showActivity}
              className="flex w-full items-center gap-1 px-4 pb-1 pt-3 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground outline-none hover:text-foreground"
            >
              <RiArrowDownSLine className={cn("size-3.5 transition-transform", showActivity ? "" : "-rotate-90")} />
              Recent activity
            </button>
            {showActivity ? (
            <ol className="space-y-0.5 p-2 pt-1">
              {activityLoading && activity.length === 0 ? (
                <li className="px-3 py-4 text-sm text-muted-foreground">Loading…</li>
              ) : activity.length === 0 ? (
                <li className="px-3 py-4 text-sm text-muted-foreground">No recent activity.</li>
              ) : (
                activity.map((it, i) => {
                  const Icon = ACT_ICON[it.kind] ?? RiCircleLine;
                  return (
                    <li key={i} className="flex items-start gap-2 rounded-md px-2 py-1.5">
                      <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm">{it.title}</div>
                        {it.detail ? <div className="truncate text-xs text-muted-foreground">{it.detail}</div> : null}
                        <div suppressHydrationWarning className="text-[11px] text-muted-foreground/80">{formatRelative(it.ts)}</div>
                      </div>
                    </li>
                  );
                })
              )}
            </ol>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unread > 0 ? `Notifications (${unread} unread)` : "Notifications"}
        className="relative flex size-8 items-center justify-center rounded-md outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <RiNotification3Line className="size-4 text-muted-foreground" />
        {unread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>
      {mounted ? createPortal(drawer, document.body) : null}
    </>
  );
}
