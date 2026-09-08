"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RiSparkling2Line, RiRefreshLine, RiBookOpenLine } from "@/lib/icons/remix-shim";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useBranding } from "@/components/branding-provider";
import { formatRelative } from "@/lib/format";
import type { PlaybookResponse, PlaybookItem } from "@/lib/ai-playbook/types";

const PRIORITY_CLS: Record<string, string> = {
  high: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
  medium: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  low: "bg-slate-500/10 text-slate-600 dark:text-slate-400",
};

function AdviceCard({ item }: { item: PlaybookItem }) {
  return (
    <div className="rounded-lg border bg-card p-3 transition-colors hover:border-foreground/15">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold">{item.title}</h3>
        {item.priority ? (
          <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium capitalize ${PRIORITY_CLS[item.priority] ?? ""}`}>
            {item.priority}
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{item.detail}</p>
      {item.metric ? (
        <p className="mt-1.5 inline-flex rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-foreground">{item.metric}</p>
      ) : null}
    </div>
  );
}

/** Fetch the overview advice. A plain async helper (no hooks/setState) shared by the
 * mount effect and the Refresh handler, so the effect can set state directly after
 * the await and stay clear of react-hooks/set-state-in-effect. */
async function fetchAdvice(path: string, refresh: boolean): Promise<{ data?: PlaybookResponse; error?: string }> {
  try {
    const res = await fetch("/api/playbook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, refresh }),
    });
    const d = (await res.json().catch(() => ({}))) as PlaybookResponse & { error?: string };
    if (!res.ok) return { error: d.error ?? "Couldn't load advice." };
    return { data: d };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't load advice." };
  }
}

/**
 * Kaisha's store-wide advice, inline on the Insights page. Same grounded engine as
 * the old top-bar Playbook drawer (`/api/playbook`, overview context) — every card
 * cites the number it's based on; the advice is cached server-side so viewing the
 * page reuses it and only "Refresh" spends new tokens. The deterministic "chips"
 * (the live numbers) always render, even when AI is unconfigured.
 */
export function KaishaAdvice({ path = "/insights" }: { path?: string }) {
  const aiName = useBranding().aiName || "Kaisha";
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PlaybookResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Load on mount. `loading` starts true so the skeleton shows immediately; the
  // setState calls sit AFTER the await inside this inline async fn, so nothing is
  // set synchronously in the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r = await fetchAdvice(path, false);
      if (cancelled) return;
      if (r.error) setError(r.error);
      else {
        setData(r.data ?? null);
        setError(null);
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [path]);

  // Refresh button — a user event, so a synchronous busy state is fine here.
  const refresh = useCallback(() => {
    setLoading(true);
    setError(null);
    void fetchAdvice(path, true).then((r) => {
      if (r.error) setError(r.error);
      else {
        setData(r.data ?? null);
        setError(null);
      }
      setLoading(false);
    });
  }, [path]);

  return (
    <Card className="animate-rise">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center gap-2">
          <span className="flex size-6 items-center justify-center rounded-md bg-violet-500/10 text-violet-500">
            <RiSparkling2Line className="size-3.5" />
          </span>
          <span className="text-sm font-semibold">What {aiName} suggests</span>
          <span className="hidden text-[11px] text-muted-foreground sm:inline">grounded in your current numbers</span>
          <Button
            variant="outline"
            size="sm"
            className="ml-auto shrink-0 gap-1"
            onClick={refresh}
            disabled={loading}
            title="Regenerate from the latest numbers"
          >
            <RiRefreshLine className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>

        {/* Live numbers this advice is based on */}
        {data?.chips?.length ? (
          <div className="flex flex-wrap gap-1.5">
            {data.chips.map((c) => (
              <span key={c.label} className="inline-flex items-baseline gap-1 rounded-md border bg-muted/40 px-2 py-1 text-xs">
                <span className="text-muted-foreground">{c.label}</span>
                <span className="font-semibold tabular-nums">{c.value}</span>
              </span>
            ))}
          </div>
        ) : null}

        {loading && !data ? (
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="animate-pulse rounded-lg border bg-card p-3">
                <div className="h-4 w-2/3 rounded bg-muted" />
                <div className="mt-2 h-3 w-full rounded bg-muted" />
                <div className="mt-1 h-3 w-4/5 rounded bg-muted" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50/60 p-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
            <p>{error}</p>
            <Button variant="outline" size="sm" className="mt-2 gap-1" onClick={refresh}>
              <RiRefreshLine className="size-3.5" /> Try again
            </Button>
          </div>
        ) : data?.unavailable ? (
          <div className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
            <RiBookOpenLine className="mb-1 size-4" /> {aiName} isn&apos;t available here for your role.
          </div>
        ) : data && !data.configured ? (
          <div className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
            <RiBookOpenLine className="mb-1 size-4" />
            AI advice is off. Add a provider in{" "}
            <Link href="/settings/ai" className="font-medium text-foreground hover:underline">
              Settings → AI APIs
            </Link>{" "}
            to turn on {aiName}. The numbers above are always available.
          </div>
        ) : data && data.items.length ? (
          <>
            {data.headline ? <p className="text-sm font-medium">{data.headline}</p> : null}
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {data.items.map((item, i) => (
                <AdviceCard key={i} item={item} />
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground" suppressHydrationWarning>
              {data.stale ? "Showing last saved advice · " : ""}
              {data.createdAt ? `Updated ${formatRelative(data.createdAt)}` : ""}
              {data.model ? ` · ${data.model.replace(/^vercel:/, "")}` : ""}
            </p>
          </>
        ) : data ? (
          <p className="text-sm text-muted-foreground">No advice yet — try Refresh.</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
