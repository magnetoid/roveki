"use client";

import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { LoaderCircleIcon, RefreshCwIcon, SparklesIcon } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { SegmentStrategy } from "@/lib/segments/strategy";

/**
 * Strategy card for a segment's detail page (feedback #16): loads the
 * AI-generated strategy grounded in THIS segment's criteria and member profile,
 * rendering the canned play (passed as `fallback`) until it arrives — and
 * keeping it when AI is off or generation fails, so the card never goes blank.
 */
export function AiStrategyCard({
  segmentId,
  tag,
  fallback,
}: {
  segmentId: number;
  tag: string;
  fallback: SegmentStrategy;
}) {
  const [strategy, setStrategy] = useState<SegmentStrategy>(fallback);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function load(refresh: boolean) {
    const setBusy = refresh ? setRefreshing : setLoading;
    setBusy(true);
    try {
      const res = await fetch(`/api/segments/${segmentId}/strategy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(refresh ? { refresh: true } : {}),
      });
      if (res.ok) setStrategy((await res.json()) as SegmentStrategy);
    } catch {
      // keep whatever is showing — the fallback play is always valid
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/segments/${segmentId}/strategy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: SegmentStrategy | null) => {
        if (!cancelled && d) setStrategy(d);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [segmentId]);

  return (
    <Card className="border-violet-200 dark:border-violet-900/60">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span className="flex min-w-0 items-center gap-2">
            <SparklesIcon className="size-4 shrink-0 text-violet-600" />
            <span className="truncate">Strategy: {strategy.name}</span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => load(true)}
            disabled={loading || refreshing}
            title="Regenerate from this segment's current data"
            className="font-normal text-muted-foreground hover:text-foreground"
          >
            {refreshing ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <RefreshCwIcon className="size-3.5" />}
            Regenerate
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {loading ? (
          <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <LoaderCircleIcon className="size-3.5 animate-spin" /> Reading this segment&rsquo;s data…
          </p>
        ) : null}
        <p className="text-muted-foreground">{strategy.whatItIs}</p>
        <p>
          <span className="font-medium">Why: </span>
          <span className="text-muted-foreground">{strategy.whyItMatters}</span>
        </p>
        <p>
          <span className="font-medium">How to target: </span>
          <span className="text-muted-foreground">{strategy.howToTarget}</span>
        </p>
        {strategy.actions.length > 0 ? (
          <div>
            <div className="font-medium">Do next:</div>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
              {strategy.actions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary">📣 {strategy.channel}</Badge>
          <Badge variant="secondary">⏱ {strategy.timing}</Badge>
          <Badge variant="secondary">🎁 {strategy.offer}</Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          In Omnisend: trigger an automation on tag <code className="rounded bg-muted px-1">{tag}</code> being added.
          {strategy.ai ? (
            <span className="mt-1 block">Generated from this segment&rsquo;s live rule and member profile.</span>
          ) : (
            <span className="mt-1 block">Standard play — AI advice appears here once an AI provider is configured.</span>
          )}
        </p>
      </CardContent>
    </Card>
  );
}
