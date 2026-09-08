"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { RiPulseLine, RiExternalLinkLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";

interface Visitor {
  key: string;
  name: string | null;
  email: string | null;
  page: string | null;
  title: string | null;
  anon: boolean;
  at: number;
  customerKey: string | null;
}

function initials(v: Visitor): string {
  const base = v.name || v.email || "Anonymous";
  return (
    base
      .split(/\s+/)
      .map((s) => s[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?"
  );
}

/** Relative age of a heartbeat. `now` is passed in so render stays pure (no Date.now() in render). */
function since(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
}

export function LivePresence() {
  const [visitors, setVisitors] = useState<Visitor[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(false);
  const [now, setNow] = useState(0);

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const res = await fetch("/api/presence", { cache: "no-store" });
        const d = (await res.json()) as { visitors?: Visitor[] };
        if (alive) {
          setVisitors(Array.isArray(d.visitors) ? d.visitors : []);
          setErr(false);
        }
      } catch {
        if (alive) setErr(true);
      } finally {
        if (alive) {
          setNow(Date.now());
          setLoading(false);
        }
      }
    }
    void load();
    const tData = setInterval(load, 10_000);
    const tClock = setInterval(() => {
      if (alive) setNow(Date.now());
    }, 1_000);
    return () => {
      alive = false;
      clearInterval(tData);
      clearInterval(tClock);
    };
  }, []);

  const ordered = [...visitors.filter((v) => !v.anon), ...visitors.filter((v) => v.anon)];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="relative flex size-2.5">
          {visitors.length ? (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          ) : null}
          <span className={cn("relative inline-flex size-2.5 rounded-full", visitors.length ? "bg-emerald-500" : "bg-gray-300 dark:bg-gray-600")} />
        </span>
        {loading
          ? "Checking who's online…"
          : err
            ? "Couldn't load presence."
            : `${visitors.length} ${visitors.length === 1 ? "person" : "people"} on the store now`}
        <span className="ml-auto text-xs">Live · refreshes every 10s</span>
      </div>

      {!loading && visitors.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          Nobody&rsquo;s on the store right now. This lights up as visitors browse, with the tracking plugin active on your site.
        </div>
      ) : (
        <div className="grid gap-2">
          {ordered.map((v) => (
            <div key={v.key} className="flex items-center gap-3 rounded-xl border bg-card p-3 shadow-sm">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-violet-500/10 text-xs font-semibold text-violet-700 dark:text-violet-300">
                {initials(v)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <span className="truncate">{v.name || v.email || "Anonymous visitor"}</span>
                  {v.customerKey ? (
                    <Link
                      href={`/contacts/${encodeURIComponent(v.customerKey)}`}
                      className="inline-flex shrink-0 items-center gap-0.5 text-xs font-normal text-violet-600 hover:underline dark:text-violet-400"
                    >
                      contact <RiExternalLinkLine className="size-3" />
                    </Link>
                  ) : v.anon ? (
                    <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">anonymous</span>
                  ) : null}
                </div>
                <div className="truncate text-xs text-muted-foreground">{v.title || v.page || "—"}</div>
              </div>
              <div className="shrink-0 text-right text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <RiPulseLine className="size-3 text-emerald-500" /> {since(v.at, now)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
