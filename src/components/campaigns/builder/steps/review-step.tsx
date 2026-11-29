"use client";

import { LoaderCircleIcon, PencilLineIcon, SendIcon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { channelMeta } from "@/lib/channels";
import type { CampaignChannel } from "@/lib/campaigns/types";
import type { StepKey } from "@/lib/campaigns/builder-state";
import { Section } from "../section";
import { MessagePreview, PreviewControls, type PreviewState } from "../message-preview";

/** One reviewable facet of the campaign, with a jump-back-to-step pencil. */
function ReviewCard({
  label,
  stepKey,
  onJump,
  children,
}: {
  label: string;
  stepKey: StepKey | null;
  onJump: (k: StepKey) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="group rounded-xl border p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-muted-foreground">{label}</div>
        {stepKey ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => onJump(stepKey)}
            className="text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
            aria-label={`Edit ${label}`}
          >
            <PencilLineIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>
      <div className="mt-1 text-sm">{children}</div>
    </div>
  );
}

export function ReviewStep({
  isResend,
  audienceLabel,
  estimate,
  channel,
  subject,
  abSummary,
  body,
  fromName,
  preview,
  previewVars,
  scheduleLabel,
  warnings,
  testing,
  sendTest,
  onJump,
}: {
  isResend: boolean;
  audienceLabel: string;
  estimate: { total: number; reachable: number } | null;
  channel: CampaignChannel;
  subject: string;
  abSummary: string | null;
  body: string;
  fromName: string;
  preview: PreviewState;
  previewVars: Record<string, string>;
  /** Read-only here: the ONE schedule control lives in the Send plan rail, so
   *  the two can never disagree about when this goes out. */
  scheduleLabel: string;
  warnings: string[];
  testing: boolean;
  sendTest: () => void;
  onJump: (k: StepKey) => void;
}) {
  const emailChannel = channel === "email";
  return (
    <Section title="Review & send" hint="One last look — check the audience, message and timing, then send.">
      <div className="grid gap-3 sm:grid-cols-2">
        <ReviewCard label="Audience" stepKey={isResend ? null : "audience"} onJump={onJump}>
          <span className="font-medium">{audienceLabel}</span>
          {estimate ? <span className="text-muted-foreground"> · {estimate.reachable} reachable</span> : null}
        </ReviewCard>
        <ReviewCard label="Channel" stepKey="channel" onJump={onJump}>
          <span className="font-medium">{channelMeta(channel).label}</span>
        </ReviewCard>
        {emailChannel ? (
          <ReviewCard label="Subject" stepKey="subject" onJump={onJump}>
            <span className="font-medium">{subject || "—"}</span>
            {abSummary ? <div className="mt-1 text-xs text-muted-foreground">{abSummary}</div> : null}
          </ReviewCard>
        ) : null}
        <ReviewCard label="When it goes out" stepKey={null} onJump={onJump}>
          <span className="font-medium">{scheduleLabel}</span>
          <div className="mt-1 text-xs text-muted-foreground">Change it in the Send plan.</div>
        </ReviewCard>
      </div>

      {/* The "opted-out contacts are skipped" note that used to sit here now
          lives in the Send plan caption, which says it WITH the count. */}
      {warnings.map((w) => (
        <div key={w} className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{w}</span>
        </div>
      ))}

      {body.trim() ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium">Final preview</div>
            {emailChannel ? (
              <Button size="sm" variant="outline" onClick={sendTest} disabled={testing}>
                {testing ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SendIcon className="size-4" />} Send test to me
              </Button>
            ) : null}
          </div>
          <PreviewControls state={preview} email={emailChannel} />
          <MessagePreview
            emailChannel={emailChannel}
            subject={subject}
            body={body}
            fromName={fromName}
            previewVars={previewVars}
            previewDark={emailChannel ? preview.previewDark : false}
            previewWidth={preview.previewWidth}
          />
        </div>
      ) : null}
    </Section>
  );
}
