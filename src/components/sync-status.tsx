"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { RiLoader4Line } from "@/lib/icons/remix-shim";
import { formatNumber } from "@/lib/format";

interface Status {
  /** Only sent while a sync is running — the banner is the only consumer. */
  counts: { orders: number; items: number; customers: number; products: number } | null;
  run: { status: string; type: string; seconds: number } | null;
  orderSpan: { oldest: string | null; newest: string | null } | null;
}

/** Fired by whatever kicks off a sync, so the banner wakes at once instead of
 *  waiting out the idle poll. */
export const SYNC_STARTED_EVENT = "roveki:sync-started";

/** Polls the sync status and shows a live progress banner while a sync runs.
 *  Survives page reloads, so a long backfill is always visible. */
export function SyncStatus() {
  const [s, setS] = useState<Status | null>(null);
  const router = useRouter();
  const wasRunning = useRef(false);

  useEffect(() => {
    let alive = true;
    const tick = async (): Promise<boolean | null> => {
      try {
        const r = await fetch("/api/sync/status", { cache: "no-store" });
        if (!r.ok) return null; // couldn't tell
        const d = (await r.json()) as Status;
        if (!alive) return null;
        setS(d);
        const running = d.run?.status === "running";
        if (wasRunning.current && !running) router.refresh(); // finished → refresh dashboard
        wasRunning.current = running;
        return running;
      } catch {
        /* ignore transient poll errors */
      }
      return null; // couldn't tell
    };
    // Two speeds. While a sync runs the banner shows live counts, so 3s is the
    // point. Idle, this only needs to notice a sync STARTING, and polling every
    // 3s forever was ~140 DB queries a minute per open tab to render nothing.
    let id: ReturnType<typeof setTimeout>;
    const schedule = (running: boolean | null) => {
      if (!alive) return;
      // `null` means the poll FAILED, not that nothing is running — and a failure
      // is likeliest mid-sync, when the database is busiest. Falling back to the
      // last known state keeps the fast cadence instead of blinding the banner
      // for a minute on one blip.
      const fast = running ?? wasRunning.current;
      id = setTimeout(loop, fast ? 3_000 : 60_000);
    };
    const loop = async () => {
      schedule(await tick());
    };
    // A sync the user just STARTED must show immediately. Idle polling is 60s and
    // router.refresh() re-renders the server tree without remounting this
    // component, so nothing would otherwise wake the pending timer — the banner
    // stayed blank for up to a minute after clicking Sync now, and a short run
    // could begin and finish entirely between two polls.
    const onStarted = () => {
      wasRunning.current = true;
      clearTimeout(id);
      void loop();
    };
    window.addEventListener(SYNC_STARTED_EVENT, onStarted);
    void loop();
    return () => {
      alive = false;
      clearTimeout(id);
      window.removeEventListener(SYNC_STARTED_EVENT, onStarted);
    };
  }, [router]);

  if (!s?.run || s.run.status !== "running") return null;
  const { counts, run, orderSpan } = s;
  if (!counts) return null; // running but counts not yet in hand
  const mins = Math.floor((run.seconds || 0) / 60);

  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm dark:border-sky-900/60 dark:bg-sky-950/30">
      <RiLoader4Line className="size-4 animate-spin text-sky-600" />
      <span className="font-medium text-sky-900 dark:text-sky-200">Syncing ({run.type})…</span>
      <span className="tabular-nums text-sky-900/80 dark:text-sky-200/80">
        {formatNumber(counts.orders)} orders · {formatNumber(counts.items)} items ·{" "}
        {formatNumber(counts.customers)} customers · {counts.products} products
      </span>
      {orderSpan?.newest ? (
        <span className="text-sky-700/70 dark:text-sky-300/60">through {orderSpan.newest.slice(0, 7)}</span>
      ) : null}
      <span className="text-sky-700/70 dark:text-sky-300/60">· {mins}m elapsed · safe to leave this page</span>
    </div>
  );
}
