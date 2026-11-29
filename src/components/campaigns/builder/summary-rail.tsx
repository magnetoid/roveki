"use client";

import { CircleCheckIcon, PencilLineIcon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CategoryBar } from "@/components/tremor/category-bar";
import { Eyebrow } from "@/components/briefing/primitives";
import { TONE_TEXT } from "@/components/briefing/tone";
import { channelMeta } from "@/lib/channels";
import type { StepKey, StepGreen } from "@/lib/campaigns/builder-state";
import type { CampaignChannel } from "@/lib/campaigns/types";

/**
 * The draft at a glance — audience reachability, channel, subject, timing —
 * with jump-to-step pencils and the open issues listed under the step they
 * belong to.
 *
 * It fills the wizard's rail on the Audience, Channel and Subject steps, where
 * there is not yet a message to preview; from the Content step on, the Send
 * plan rail takes the column. It no longer owns its own width or breakpoint:
 * the rail column does, so the two rails can swap without the layout moving.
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
                {abEnabled ? <span className="ml-1.5 rounded bg-primary/10 px-1 py-0.5 text-2xs font-medium text-primary">A/B</span> : null}
              </span>
            ),
          },
        ]
      : []),
    { key: "review", label: "Timing", ok: true, value: <span className="font-medium">{scheduleLabel}</span> },
  ];

  return (
    <div className="space-y-3 rounded-xl border bg-card p-4">
      <Eyebrow>Campaign summary</Eyebrow>
      {rows.map((r) => {
        const rowIssues = issues[r.key] ?? [];
        return (
          <div key={r.key} className="group space-y-1 border-b pb-3 text-sm last:border-0 last:pb-0">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                {r.ok ? (
                  <CircleCheckIcon className="size-3.5 text-delta-up" />
                ) : (
                  <TriangleAlertIcon className={cn("size-3.5", TONE_TEXT.warn)} />
                )}
                {r.label}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => onJump(r.key)}
                className="text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                aria-label={`Edit ${r.label}`}
              >
                <PencilLineIcon className="size-3.5" />
              </Button>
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
  );
}
