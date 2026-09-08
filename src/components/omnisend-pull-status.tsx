"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { RiLoader4Line } from "@/lib/icons/remix-shim";
import { formatNumber } from "@/lib/format";

interface Status {
  running: boolean;
  contacts: number;
  run: { status: string; seconds: number } | null;
}

/** Polls the Omnisend pull status and shows a live banner while a pull runs.
 *  Detects "running" from the sync_runs row (durable across serverless instances),
 *  and refreshes the page when a run finishes so the runs table updates. */
export function OmnisendPullStatus() {
  const [s, setS] = useState<Status | null>(null);
  const router = useRouter();
  const wasRunning = useRef(false);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await fetch("/api/omnisend/sync", { cache: "no-store" });
        if (!r.ok) return;
        const d = (await r.json()) as Status;
        if (!alive) return;
        setS(d);
        const running = d.run?.status === "running";
        if (wasRunning.current && !running) router.refresh();
        wasRunning.current = running;
      } catch {
        /* ignore transient poll errors */
      }
    };
    tick();
    const id = setInterval(tick, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [router]);

  if (s?.run?.status !== "running") return null;
  const mins = Math.floor((s.run.seconds || 0) / 60);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm dark:border-sky-900/60 dark:bg-sky-950/30">
      <RiLoader4Line className="size-4 animate-spin text-sky-600" />
      <span className="font-medium text-sky-900 dark:text-sky-200">Pulling from Omnisend…</span>
      <span className="tabular-nums text-sky-900/80 dark:text-sky-200/80">
        {formatNumber(s.contacts)} contacts enriched
      </span>
      <span className="text-sky-700/70 dark:text-sky-300/60">· {mins}m elapsed · read-only · safe to leave this page</span>
    </div>
  );
}
