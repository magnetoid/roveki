"use client";

import { useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Eyebrow, Panel } from "@/components/briefing/primitives";
import { FactRows } from "@/components/briefing/rows";
import {
  recipientsValue,
  attributionValue,
  sendPlanCaption,
  unsubscribeNote,
  fromNameNote,
  type SendPlanFigures,
} from "@/lib/campaigns/send-plan";
import { MessagePreview, PreviewControls, PreviewToggles, type PreviewState } from "./message-preview";

/**
 * The wizard's right-hand rail on the Content and Review steps: what the
 * message looks like, and what sending it will actually do.
 *
 * The three plan rows are deliberately the ones a sender is answerable for —
 * who gets it, when, and how long their orders keep counting for it — and the
 * caption under them is composed by lib/campaigns/send-plan.ts rather than
 * assembled here, so the sentence and the figures above it can never disagree
 * (ADR 0016) and every bare count carries its meaning (ADR 0011).
 *
 * The schedule lives HERE and nowhere else. It used to be a card on the Review
 * step; with the rail visible from the Content step on, two controls over one
 * piece of state would have been free to disagree, so the Review step now reads
 * the same lifted value back as text.
 */
export function SendPlanRail({
  showPreview,
  emailChannel,
  subject,
  body,
  fromName,
  hasPublicUrl,
  preview,
  previewVars,
  figures,
  sendMode,
  setSendMode,
  scheduledAt,
  setScheduledAt,
  scheduleLabel,
}: {
  /** Off on the Review step, where the stage already shows the full-size
   *  final preview — the same email twice is not twice the check. */
  showPreview: boolean;
  emailChannel: boolean;
  subject: string;
  body: string;
  fromName: string;
  hasPublicUrl: boolean;
  preview: PreviewState;
  previewVars: Record<string, string>;
  figures: SendPlanFigures;
  sendMode: "now" | "later";
  setSendMode: (m: "now" | "later") => void;
  scheduledAt: string;
  setScheduledAt: (v: string) => void;
  scheduleLabel: string;
}) {
  const note = unsubscribeNote(hasPublicUrl);
  return (
    <div className="flex flex-col gap-4">
      {showPreview && body.trim() ? (
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Eyebrow>Preview</Eyebrow>
            <PreviewControls state={preview} email={emailChannel} compact />
          </div>
          <div className="mt-2">
            <MessagePreview
              emailChannel={emailChannel}
              subject={subject}
              body={body}
              fromName={fromName}
              previewVars={previewVars}
              previewDark={emailChannel ? preview.previewDark : false}
              previewWidth={preview.previewWidth}
              size="rail"
              footerNote={emailChannel ? { text: note.text, warn: note.warn } : undefined}
            />
          </div>
          {emailChannel ? (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <PreviewToggles state={preview} />
              <span className="text-2xs leading-[1.4] text-muted-foreground">{fromNameNote(fromName)}</span>
            </div>
          ) : null}
        </section>
      ) : null}

      <Panel title="Send plan" caption={sendPlanCaption(figures)}>
        <FactRows
          rows={[
            { label: "Recipients", value: recipientsValue(figures) },
            {
              label: "Schedule",
              value: scheduleLabel,
              control: (
                <ScheduleControl
                  label={scheduleLabel}
                  sendMode={sendMode}
                  setSendMode={setSendMode}
                  scheduledAt={scheduledAt}
                  setScheduledAt={setScheduledAt}
                />
              ),
            },
            { label: "Attribution window", value: attributionValue(figures.attributionWindowDays) },
          ]}
        />
      </Panel>
    </div>
  );
}

/** The schedule as a value you can open: it reads as a fact in the plan until
 * you want to change it, which is the shape the other two rows have. */
function ScheduleControl({
  label,
  sendMode,
  setSendMode,
  scheduledAt,
  setScheduledAt,
}: {
  label: string;
  sendMode: "now" | "later";
  setSendMode: (m: "now" | "later") => void;
  scheduledAt: string;
  setScheduledAt: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col items-end gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 rounded-sm text-right text-sm font-medium text-foreground outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {label}
        <ChevronDownIcon className={cn("size-3.5 text-muted-foreground transition-transform", open ? "rotate-180" : "")} />
      </button>
      {open ? (
        <div className="flex w-full flex-col gap-1.5 rounded-lg border bg-background p-2 text-xs font-normal">
          <RadioGroup name="sendmode" value={sendMode} onValueChange={(v) => setSendMode(v as "now" | "later")} className="gap-1.5">
            <Label className="text-xs">
              <RadioGroupItem value="now" />
              <span className="font-medium">Send now</span>
            </Label>
            <Label className="text-xs">
              <RadioGroupItem value="later" />
              <span className="font-medium">Schedule for</span>
            </Label>
          </RadioGroup>
          <Input
            type="datetime-local"
            value={scheduledAt}
            onChange={(e) => {
              setScheduledAt(e.target.value);
              setSendMode("later");
            }}
            className="h-8.5 text-xs"
          />
        </div>
      ) : null}
    </div>
  );
}
