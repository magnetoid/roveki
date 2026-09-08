"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { RiPhoneLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import type { CallView } from "@/lib/calls/calls";

const LIVE = ["initiated", "ringing", "in-progress"];

function elapsed(startedAt: string | Date | null, now: number): string {
  if (!startedAt) return "";
  const s = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Global active-call HUD: a bottom-right widget that appears while the current
 * operator has a live bridge call, showing the client, a recording indicator, a
 * live timer and a Hang up button. Renders nothing when there's no live call, so
 * it's SSR/hydration-safe (both sides start empty). In Bridge mode the audio is
 * on the operator's phone — this is the control surface, not a softphone.
 */
export function CallHud() {
  const [calls, setCalls] = useState<CallView[]>([]);
  const [ending, setEnding] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/calls/active", { cache: "no-store" });
      if (!res.ok) return;
      const d = (await res.json()) as { calls?: CallView[] };
      setCalls((d.calls ?? []).filter((c) => LIVE.includes(c.status)));
    } catch {
      /* transient network error — keep the current state */
    }
  }, []);

  // Initial load + refresh when a call is placed elsewhere (New call dialog). The
  // initial fetch is deferred a tick so it isn't a synchronous setState-in-effect.
  useEffect(() => {
    const t = setTimeout(refresh, 0);
    const onPlaced = () => refresh();
    window.addEventListener("calls:placed", onPlaced);
    return () => {
      clearTimeout(t);
      window.removeEventListener("calls:placed", onPlaced);
    };
  }, [refresh]);

  // Poll fast while a call is live, slowly otherwise (to catch calls placed elsewhere).
  const active = calls.length > 0;
  useEffect(() => {
    const id = setInterval(refresh, active ? 3000 : 12000);
    return () => clearInterval(id);
  }, [active, refresh]);

  // Tick the on-call timer once a second.
  useEffect(() => {
    if (!calls.some((c) => c.status === "in-progress")) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [calls]);

  async function hangUp(id: number) {
    setEnding(id);
    try {
      const res = await fetch(`/api/calls/${id}/hangup`, { method: "POST" });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not hang up");
      toast.success("Hanging up…");
      setCalls((prev) => prev.filter((c) => c.id !== id)); // optimistic; poll confirms
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not hang up");
    } finally {
      setEnding(null);
    }
  }

  if (!calls.length) return null;
  const c = calls[0]; // newest live call
  const ringing = c.status === "initiated" || c.status === "ringing";

  return (
    <div className="fixed bottom-4 right-4 z-50 w-72 animate-rise overflow-hidden rounded-xl border bg-card shadow-lg print:hidden">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <span className={`inline-block size-2 rounded-full ${ringing ? "animate-pulse bg-amber-500" : "bg-emerald-500"}`} />
        <span className="text-sm font-medium">{ringing ? "Ringing your phone…" : "On call"}</span>
        {!ringing ? (
          <span className="ml-auto text-xs tabular-nums text-muted-foreground">{elapsed(c.startedAt, now)}</span>
        ) : null}
      </div>
      <div className="space-y-0.5 px-3 py-2">
        {c.customerName && c.customerKey ? (
          <Link href={`/contacts/${encodeURIComponent(c.customerKey)}`} className="text-sm font-medium hover:underline">
            {c.customerName}
          </Link>
        ) : (
          <div className="text-sm font-medium">{c.customerName ?? c.clientNumber}</div>
        )}
        <div className="text-xs text-muted-foreground">{c.clientNumber}</div>
        {!ringing ? (
          <div className="flex items-center gap-1.5 pt-0.5 text-xs text-rose-600">
            <span className="inline-block size-2 animate-pulse rounded-full bg-rose-600" /> Recording
          </div>
        ) : null}
      </div>
      <div className="border-t px-3 py-2">
        <button
          onClick={() => hangUp(c.id)}
          disabled={ending === c.id}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
        >
          {ending === c.id ? <RiLoader4Line className="size-4 animate-spin" /> : <RiPhoneLine className="size-4 rotate-[135deg]" />}
          Hang up
        </button>
      </div>
      {calls.length > 1 ? (
        <div className="border-t px-3 py-1 text-center text-[11px] text-muted-foreground">+{calls.length - 1} more active</div>
      ) : null}
    </div>
  );
}
