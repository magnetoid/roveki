"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiCheckLine, RiLoader4Line, RiCheckboxCircleLine, RiCloseCircleLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { DEAL_STAGES, dealWinProbability, isDealTerminal } from "@/lib/crm/constants";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";

const OPEN_STAGES = DEAL_STAGES.filter((s) => !isDealTerminal(s.value));

/**
 * Work-the-deal control: a click-to-advance stage stepper plus one-click
 * Mark won / Mark lost, and the live win probability + weighted value. All
 * changes PATCH /api/deals/{id} (the single deal-mutation endpoint) then refresh.
 */
export function StageStepper({
  dealId,
  stage,
  value,
  currency,
}: {
  dealId: number;
  stage: string;
  value: string | null;
  currency: string;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState<string | null>(null);
  const [lostOpen, setLostOpen] = useState(false);
  const [reason, setReason] = useState("");

  const terminal = isDealTerminal(stage);
  const currentIdx = OPEN_STAGES.findIndex((s) => s.value === stage);
  const prob = dealWinProbability(stage);
  const num = Number(value) || 0;
  const weighted = num * prob;

  async function setStage(next: string, extra?: Record<string, unknown>) {
    if (saving) return;
    setSaving(next);
    try {
      const res = await fetch(`/api/deals/${dealId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ stage: next, ...extra }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Could not update the stage");
      setLostOpen(false);
      setReason("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update the stage");
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="mb-4 rounded-xl border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-sm">
          <span className="text-muted-foreground">Win probability</span>
          <span className="font-semibold tabular-nums">{Math.round(prob * 100)}%</span>
          {num > 0 ? (
            <span className="text-muted-foreground">
              · weighted <span className="font-semibold tabular-nums text-foreground">{formatCurrency(weighted, currency)}</span>
            </span>
          ) : null}
        </div>
        {!terminal ? (
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => setStage("converted")} disabled={!!saving}>
              {saving === "converted" ? <RiLoader4Line className="size-4 animate-spin" /> : <RiCheckboxCircleLine className="size-4" />}
              Mark won
            </Button>
            <Button size="sm" variant="outline" onClick={() => setLostOpen((v) => !v)} disabled={!!saving}>
              <RiCloseCircleLine className="size-4" /> Mark lost
            </Button>
          </div>
        ) : (
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
              stage === "converted"
                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "bg-rose-500/10 text-rose-700 dark:text-rose-400",
            )}
          >
            {stage === "converted" ? <RiCheckboxCircleLine className="size-3.5" /> : <RiCloseCircleLine className="size-3.5" />}
            {stage === "converted" ? "Won" : "Lost"}
          </span>
        )}
      </div>

      {/* Stepper */}
      <ol className="flex items-center gap-1 overflow-x-auto pb-1">
        {OPEN_STAGES.map((s, i) => {
          const done = !terminal && i < currentIdx;
          const active = !terminal && i === currentIdx;
          return (
            <li key={s.value} className="flex min-w-0 flex-1 items-center gap-1">
              <button
                type="button"
                onClick={() => setStage(s.value)}
                disabled={!!saving || active}
                title={s.label}
                className={cn(
                  "group flex min-w-0 flex-1 flex-col items-center gap-1 rounded-md px-1.5 py-1.5 text-center transition-colors",
                  active ? "bg-primary/10" : "hover:bg-muted",
                )}
              >
                <span
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                    active
                      ? "bg-primary text-primary-foreground"
                      : done
                        ? "bg-emerald-500 text-white"
                        : "border bg-background text-muted-foreground",
                  )}
                >
                  {saving === s.value ? <RiLoader4Line className="size-3 animate-spin" /> : done ? <RiCheckLine className="size-3.5" /> : i + 1}
                </span>
                <span className={cn("truncate text-[11px] leading-tight", active ? "font-medium text-foreground" : "text-muted-foreground")}>
                  {s.label}
                </span>
              </button>
              {i < OPEN_STAGES.length - 1 ? <span className={cn("h-px w-3 shrink-0", i < currentIdx ? "bg-emerald-500" : "bg-border")} /> : null}
            </li>
          );
        })}
      </ol>

      {lostOpen ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason lost (optional)…"
            className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => setStage("lost", { reasonLost: reason.trim() || null })}
            disabled={!!saving}
          >
            {saving === "lost" ? <RiLoader4Line className="size-4 animate-spin" /> : <RiCloseCircleLine className="size-4" />}
            Confirm lost
          </Button>
        </div>
      ) : null}
    </div>
  );
}
