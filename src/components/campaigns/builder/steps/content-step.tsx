"use client";

import type { RefObject } from "react";
import Link from "next/link";
import { RiPaletteLine, RiSendPlaneLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { SMS_MAX_LEN } from "@/lib/campaigns/types";
import { Section, IssueList } from "../section";
import { MessagePreview, PreviewControls, type PreviewState } from "../message-preview";

/** Merge tokens the send pipeline resolves per-recipient (buildTemplateVars). */
const MERGE_TAGS = [
  { token: "{first_name}", label: "First name" },
  { token: "{last_name}", label: "Last name" },
  { token: "{full_name}", label: "Full name" },
  { token: "{company}", label: "Company" },
];

export function ContentStep({
  campaignId,
  emailChannel,
  subject,
  body,
  setBody,
  saveBody,
  insertMerge,
  bodyRef,
  fromName,
  preview,
  previewVars,
  testing,
  sendTest,
  issues,
  aiSlot,
}: {
  campaignId: number;
  emailChannel: boolean;
  subject: string;
  body: string;
  setBody: (v: string) => void;
  saveBody: () => void;
  insertMerge: (token: string) => void;
  bodyRef: RefObject<HTMLTextAreaElement | null>;
  fromName: string;
  preview: PreviewState;
  previewVars: Record<string, string>;
  testing: boolean;
  sendTest: () => void;
  issues?: string[];
  /** "Draft with AI" affordance for the email empty state (AI-configured only). */
  aiSlot?: React.ReactNode;
}) {
  return (
    <Section
      title="The message"
      hint={emailChannel ? "Design the email in the visual editor. Personalization tokens are resolved per recipient." : "Write the message. Insert a token to personalize it per recipient."}
    >
      {emailChannel ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {/* `from=build` is what brings you BACK here. Without it the designer's
                Exit went to the campaign detail page and the wizard was simply
                abandoned mid-flow — you had to navigate back in and find your
                place again. The automation editor has always passed its builder
                as the exit; campaigns was the one that didn't. */}
            <Button size="sm" render={<Link href={`/campaigns/${campaignId}/design?from=build`} />}>
              <RiPaletteLine className="size-4" /> {body.trim() ? "Edit in designer" : "Open email designer"}
            </Button>
            <Button size="sm" variant="outline" onClick={sendTest} disabled={testing || !body.trim()}>
              {testing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />} Send test to me
            </Button>
          </div>
          {body.trim() ? (
            <div className="space-y-2">
              <PreviewControls state={preview} email />
              <MessagePreview
                emailChannel
                subject={subject}
                body={body}
                fromName={fromName}
                previewVars={previewVars}
                previewDark={preview.previewDark}
                previewWidth={preview.previewWidth}
              />
            </div>
          ) : (
            <>
              <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                No content yet — open the designer to build your email.
              </div>
              {aiSlot}
            </>
          )}
          <IssueList issues={issues} />
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {MERGE_TAGS.map((m) => (
              <button
                key={m.token}
                type="button"
                onClick={() => insertMerge(m.token)}
                className="rounded-md border bg-muted/40 px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {m.label}
              </button>
            ))}
          </div>
          <textarea
            ref={bodyRef}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onBlur={saveBody}
            rows={8}
            maxLength={SMS_MAX_LEN}
            placeholder={`Hi {first_name}, …`}
            className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Tokens are filled in per recipient at send time.</span>
            <span className={cn("tabular-nums", body.length > SMS_MAX_LEN ? "text-rose-600" : "")}>
              {body.length}/{SMS_MAX_LEN}
            </span>
          </div>
          <IssueList issues={issues} />
          {body.trim() ? (
            <div className="space-y-2 pt-1">
              <PreviewControls state={preview} email={false} />
              <MessagePreview emailChannel={false} subject={subject} body={body} fromName={fromName} previewVars={previewVars} previewDark={false} />
            </div>
          ) : null}
        </div>
      )}
    </Section>
  );
}
