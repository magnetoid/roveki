"use client";

import { RiPencilLine, RiSendPlaneLine, RiLoader4Line, RiAlertLine, RiInformationLine } from "@/lib/icons/remix-shim";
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
    <div className="group rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
        {stepKey ? (
          <button
            type="button"
            onClick={() => onJump(stepKey)}
            className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100"
            aria-label={`Edit ${label}`}
          >
            <RiPencilLine className="size-3.5" />
          </button>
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
  sendMode,
  setSendMode,
  scheduledAt,
  setScheduledAt,
  warnings,
  testing,
  sendTest,
  onJump,
  scheduleNote,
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
  sendMode: "now" | "later";
  setSendMode: (m: "now" | "later") => void;
  scheduledAt: string;
  setScheduledAt: (v: string) => void;
  warnings: string[];
  testing: boolean;
  sendTest: () => void;
  onJump: (k: StepKey) => void;
  scheduleNote?: string | null;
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
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="sendmode" checked={sendMode === "now"} onChange={() => setSendMode("now")} />
              <span className="font-medium">Send now</span>
            </label>
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <input type="radio" name="sendmode" checked={sendMode === "later"} onChange={() => setSendMode("later")} />
              <span className="font-medium">Schedule for</span>
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => {
                  setScheduledAt(e.target.value);
                  setSendMode("later");
                }}
                className="rounded-md border bg-background px-2 py-1 text-sm"
              />
            </label>
            {scheduleNote ? <p className="text-xs text-muted-foreground">{scheduleNote}</p> : null}
          </div>
        </ReviewCard>
      </div>

      {warnings.map((w) => (
        <div key={w} className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
          <RiAlertLine className="mt-0.5 size-4 shrink-0" />
          <span>{w}</span>
        </div>
      ))}

      <div className="flex items-start gap-2 rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
        <RiInformationLine className="mt-0.5 size-4 shrink-0" />
        <span>Contacts who&rsquo;ve opted out of this channel are skipped automatically at send time.</span>
      </div>

      {body.trim() ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium">Final preview</div>
            {emailChannel ? (
              <Button size="sm" variant="outline" onClick={sendTest} disabled={testing}>
                {testing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />} Send test to me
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
