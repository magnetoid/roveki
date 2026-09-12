"use client";

/**
 * Internal update system: a deploy leaves already-open tabs running the old
 * build (stale chunks, old UI) until someone happens to reload. This polls
 * /api/version every few minutes — and immediately when the tab regains
 * focus — and, once the served build differs from the one this tab booted
 * with, shows a single persistent toast offering Refresh / What's new.
 * Renders nothing itself.
 */
import { useEffect, useRef } from "react";
import { toast } from "sonner";

const POLL_MS = 4 * 60 * 1000;

export function UpdateNotifier({ current }: { current?: string }) {
  const notified = useRef(false);

  useEffect(() => {
    if (!current) return;
    let stopped = false;

    async function check() {
      if (stopped || notified.current || document.hidden) return;
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const d = (await res.json()) as { build?: string };
        if (d.build && d.build !== current) {
          notified.current = true;
          toast.info(`Update available — ${d.build}`, {
            id: "app-update",
            duration: Infinity,
            description: "A new version has been deployed. Refresh to get the latest.",
            action: { label: "Refresh", onClick: () => window.location.reload() },
            cancel: {
              label: "What's new",
              onClick: () => {
                // Full navigation on purpose — it loads the new build's chunks too.
                window.location.assign(new URL("/version", window.location.origin).href);
              },
            },
          });
        }
      } catch {
        /* offline or transient — the next tick retries */
      }
    }

    const iv = setInterval(() => void check(), POLL_MS);
    const onVisibility = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [current]);

  return null;
}
