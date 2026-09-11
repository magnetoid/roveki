"use client";

import { useState, useTransition } from "react";
import { RiRefreshLine, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { toast } from "sonner";
import { formatRelative } from "@/lib/format";

interface Summary {
  summary: string;
  nextAction: string;
  model?: string | null;
  createdAt?: string | Date | null;
}

/**
 * The saved AI read of this account, as a rail card's contents.
 *
 * It used to be a violet-tinted Card in the main column, directly above the
 * page's own next-best-action — two "what to do" claims, one of them from a
 * model and one from SQL, competing at the same size. It now sits in the rail as
 * supporting context: the headline of the page is computed (ADR 0016), and this
 * is the paragraph beside it.
 *
 * Graceful-off is the charter rule that matters here: with no provider
 * configured the card says so and offers nothing, and nothing else on the page
 * depends on it.
 */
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

  if (!configured) {
    return (
      <p className="text-[12.5px] leading-[1.55] text-muted-foreground">
        AI summaries are off. Add a provider in <span className="font-bold text-foreground">Settings → AI APIs</span>{" "}
        (Anthropic key or Vercel AI Gateway).
      </p>
    );
  }

  if (!data) {
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-[12.5px] leading-[1.55] text-muted-foreground">
          A plain-English read of this account, written from its own order history.
        </p>
        <button
          type="button"
          onClick={generate}
          disabled={pending}
          className="inline-flex w-fit items-center gap-1.5 rounded-[6px] border px-2.5 py-1.5 text-[12px] font-bold transition-colors hover:bg-accent disabled:opacity-50"
        >
          <RiSparkling2Line className="size-3.5" /> {pending ? "Generating…" : "Generate"}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-pretty text-[12.5px] leading-[1.6] text-muted-foreground">{data.summary}</p>
      {data.nextAction ? (
        <p className="text-[12.5px] leading-[1.55] text-muted-foreground">
          <span className="font-bold text-foreground">It suggests:</span> {data.nextAction}
        </p>
      ) : null}
      <div className="flex items-center gap-3 text-[11.5px] text-muted-foreground">
        {data.createdAt ? <span suppressHydrationWarning>Written {formatRelative(data.createdAt)}</span> : null}
        <button
          type="button"
          onClick={generate}
          disabled={pending}
          className="inline-flex items-center gap-1 font-bold hover:text-foreground disabled:opacity-50"
        >
          <RiRefreshLine className={`size-3 ${pending ? "animate-spin" : ""}`} /> Regenerate
        </button>
      </div>
    </div>
  );
}
