"use client";

import { RiPencilLine, RiAlertLine, RiCheckboxCircleLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { CategoryBar } from "@/components/tremor/category-bar";
import { channelMeta } from "@/lib/channels";
import type { StepKey, StepGreen } from "@/lib/campaigns/builder-state";
import type { CampaignChannel } from "@/lib/campaigns/types";

/**
 * Persistent campaign summary on xl+ screens: the whole draft at a glance
 * (audience reachability, channel, subject, timing) with jump-to-step pencils
 * and the open issues listed under the step they belong to.
 */
export function SummaryRail({
  audienceLabel,
  estimate,
  channel,
  subject,
  abEnabled,
  scheduleLabel,
  green,
  issues,
  onJump,
}: {
  audienceLabel: string;
  estimate: { total: number; reachable: number } | null;
  channel: CampaignChannel;
  subject: string;
  abEnabled: boolean;
  scheduleLabel: string;
  green: StepGreen;
  issues: Partial<Record<StepKey, string[]>>;
  onJump: (k: StepKey) => void;
}) {
  const email = channel === "email";
  const rows: { key: StepKey; label: string; value: React.ReactNode; ok: boolean }[] = [
    {
      key: "audience",
      label: "Audience",
      ok: green.audience,
      value: (
        <div className="space-y-2">
          <div className="truncate font-medium">{audienceLabel}</div>
          {estimate ? (
            <CategoryBar
              values={[estimate.reachable, Math.max(0, estimate.total - estimate.reachable)]}
              labels={["Reachable", "Unreachable"]}
            />
          ) : null}
        </div>
      ),
    },
    { key: "channel", label: "Channel", ok: green.from, value: <span className="font-medium">{channelMeta(channel).label}</span> },
    ...(email
      ? [
          {
            key: "subject" as StepKey,
            label: "Subject",
            ok: green.subject,
            value: (
              <span className="line-clamp-2 font-medium">
                {subject || <span className="font-normal text-muted-foreground">Not written yet</span>}
                {abEnabled ? <span className="ml-1.5 rounded bg-primary/10 px-1 py-0.5 text-[10px] font-semibold text-primary">A/B</span> : null}
              </span>
            ),
          },
        ]
      : []),
    { key: "review", label: "Timing", ok: true, value: <span className="font-medium">{scheduleLabel}</span> },
  ];

  return (
    <aside className="hidden w-72 shrink-0 xl:block">
      <div className="sticky top-4 space-y-3 rounded-xl border bg-muted/20 p-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Campaign summary</div>
        {rows.map((r) => {
          const rowIssues = issues[r.key] ?? [];
          return (
            <div key={r.key} className="group space-y-1 border-b pb-3 text-sm last:border-0 last:pb-0">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  {r.ok ? (
                    <RiCheckboxCircleLine className="size-3.5 text-emerald-500" />
                  ) : (
                    <RiAlertLine className="size-3.5 text-amber-500" />
                  )}
                  {r.label}
                </span>
                <button
                  type="button"
                  onClick={() => onJump(r.key)}
                  className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100"
                  aria-label={`Edit ${r.label}`}
                >
                  <RiPencilLine className="size-3.5" />
                </button>
              </div>
              <div className={cn("min-w-0", r.ok ? "" : "opacity-80")}>{r.value}</div>
              {rowIssues.map((msg) => (
                <p key={msg} className="text-xs text-amber-600 dark:text-amber-400">
                  {msg}
                </p>
              ))}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
