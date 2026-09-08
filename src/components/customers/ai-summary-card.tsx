"use client";

import { useState, useTransition } from "react";
import { RiRefreshLine, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatRelative } from "@/lib/format";

interface Summary {
  summary: string;
  nextAction: string;
  model?: string | null;
  createdAt?: string | Date | null;
}

export function AiSummaryCard({
  customerKey,
  initial,
  configured,
}: {
  customerKey: string;
  initial: Summary | null;
  configured: boolean;
}) {
  const [data, setData] = useState<Summary | null>(initial);
  const [pending, start] = useTransition();

  function generate() {
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/ai-summary`, {
        method: "POST",
      });
      const d = (await res.json().catch(() => ({}))) as Summary & { error?: string };
      if (res.ok) {
        setData({ summary: d.summary, nextAction: d.nextAction, model: d.model, createdAt: d.createdAt });
      } else {
        toast.error(d.error ?? "Could not generate summary");
      }
    });
  }

  return (
    <Card className="border-violet-200 bg-violet-50/40 dark:border-violet-500/20 dark:bg-violet-500/5">
      <CardContent className="pt-6">
        <div className="mb-3 flex items-center gap-2">
          <RiSparkling2Line className="size-4 shrink-0 text-violet-500" />
          <h2 className="text-sm font-semibold text-violet-700 dark:text-violet-400">AI summary</h2>
        </div>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            {data ? (
              <>
                <p className="text-sm">{data.summary}</p>
                {data.nextAction ? (
                  <p className="mt-2 text-sm">
                    <span className="font-medium text-violet-700 dark:text-violet-400">
                      Next best action:
                    </span>{" "}
                    {data.nextAction}
                  </p>
                ) : null}
                <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                  {data.createdAt ? <span suppressHydrationWarning>Updated {formatRelative(data.createdAt)}</span> : null}
                  {configured ? (
                    <button
                      onClick={generate}
                      disabled={pending}
                      className="inline-flex items-center gap-1 hover:text-foreground"
                    >
                      <RiRefreshLine className={`size-3 ${pending ? "animate-spin" : ""}`} /> Regenerate
                    </button>
                  ) : null}
                </div>
              </>
            ) : configured ? (
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  Generate a plain-English summary and next-best-action for this customer.
                </p>
                <Button size="sm" onClick={generate} disabled={pending} className="shrink-0 gap-1">
                  <RiSparkling2Line className="size-4" /> {pending ? "Generating…" : "Generate"}
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                AI summaries are off. Add a provider in <span className="font-medium text-foreground">Settings → AI APIs</span>{" "}
                (Anthropic key or Vercel AI Gateway).
              </p>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
