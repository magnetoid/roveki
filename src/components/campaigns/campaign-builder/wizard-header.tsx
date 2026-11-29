"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/briefing/chips";
import { RiCheckLine, RiLoader4Line, RiSendPlaneLine } from "@/lib/icons/remix-shim";
import { CAMPAIGN_STATUS_LABEL, type CampaignStatus } from "@/lib/campaigns/types";
import { BuilderMenu } from "./builder-menu";

/**
 * What this campaign is on the left, what you can do to it on the right.
 *
 * Send lives HERE rather than in the footer so it is visible — and explains
 * itself — from the first step, saying how many gates are still shut instead of
 * appearing only once you reach the last one.
 */
export function WizardHeader({
  id,
  name,
  status,
  saving,
  savedLabel,
  canSend,
  sending,
  sendLabel,
  sendTitle,
  sendDisabled,
  onSend,
  onRename,
}: {
  id: number;
  name: string;
  status: string;
  saving: boolean;
  /** "Saving…" / "Saved" / "" — empty hides the indicator entirely. */
  savedLabel: string;
  /** Role gate. A locked button that never unlocks for this person is a worse
   * lie than a sentence saying so. */
  canSend: boolean;
  sending: boolean;
  sendLabel: string;
  /** Why Send is locked, if it is. */
  sendTitle: string | undefined;
  sendDisabled: boolean;
  onSend: () => void;
  onRename: () => void;
}) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-[10px] sm:px-4">
      <Link
        href={`/campaigns/${id}`}
        className="shrink-0 text-12p5 text-muted-foreground transition-colors hover:text-foreground"
      >
        ← Exit
      </Link>
      <span className="h-4 w-px shrink-0 bg-border" aria-hidden />
      <span className="min-w-0 truncate text-sm font-semibold">{name.trim() || "Untitled campaign"}</span>
      {/* Always "Draft" here — the page redirects any other status away — but
          read from the label map rather than typed, so it stays true if that
          ever changes. */}
      <Chip tone="neutral">{CAMPAIGN_STATUS_LABEL[status as CampaignStatus]}</Chip>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {savedLabel ? (
          <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:inline-flex">
            {saving ? (
              <RiLoader4Line className="size-3.5 animate-spin" />
            ) : (
              <RiCheckLine className="size-3.5 text-delta-up" />
            )}
            {savedLabel}
          </span>
        ) : null}
        <BuilderMenu detailsHref={`/campaigns/${id}`} onRename={onRename} />
        {canSend ? (
          // The title sits on the WRAPPER: a disabled button has
          // pointer-events:none, so a title on the button itself would never
          // be shown — and the tooltip is the half that names the step.
          <span title={sendTitle} className="inline-flex">
            <Button onClick={onSend} disabled={sendDisabled}>
              {sending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />}
              {sendLabel}
            </Button>
          </span>
        ) : (
          // A locked button that never unlocks for this person is a worse lie
          // than a sentence saying so.
          <span className="text-xs text-muted-foreground">Only managers can send</span>
        )}
      </div>
    </header>
  );
}
