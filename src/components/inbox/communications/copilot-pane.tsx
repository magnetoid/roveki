"use client";

import { useState } from "react";
import { toast } from "sonner";
import { RiLoader4Line, RiMagicLine, RiArrowRightSLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { KaishaAvatar } from "@/components/kaisha-avatar";
import { useBranding } from "@/components/branding-provider";
import { RailCard } from "@/components/briefing/notices";
import { Chip } from "@/components/briefing/chips";
import type { Tone } from "@/components/briefing/tone";
import { channelMeta as chan } from "@/lib/channels";
import type { ConversationContext } from "@/lib/messaging/inbox";
import { accountStanding, groundingCaption } from "@/lib/messaging/inbox-copy";
import type { Sentiment } from "@/lib/agent/conversation-copilot";
import { conversationRef } from "@/lib/messaging/inbox-ref";
import type { Selection } from "./types";
import { ContextRail } from "./context-rail";

interface Insight {
  summary: string;
  sentiment: Sentiment;
  nextAction: string;
  suggestedChannel: string;
  draftReply: string;
}

const SENTIMENT: Record<Sentiment, { label: string; tone: Tone }> = {
  positive: { label: "Positive", tone: "ok" },
  neutral: { label: "Neutral", tone: "neutral" },
  negative: { label: "Negative", tone: "risk" },
};

/**
 * The copilot rail — three cards, two provenances.
 *
 * The distinction the whole rail is built on: the summary and the drafted reply
 * are MODEL OUTPUT and appear only when AI is configured and an operator asked
 * for them; the account-standing sentence and the grounding caption are
 * ARITHMETIC over columns `customer_metrics` already holds, and read identically
 * whether AI is on or off (ADR 0016 — the copilot prompt is explicitly told
 * never to invent an order count or a due date, so it cannot be the source of
 * one). Keeping them in separate sentences is what lets a rep tell which is
 * which at a glance.
 *
 * Nothing here auto-sends: a draft lands in the composer for a human to read.
 */
export function CopilotPane({
  selection,
  context,
  aiConfigured,
  currency,
  canSeeDrafts,
  onUseDraft,
  onCollapse,
}: {
  selection: Selection;
  context: ConversationContext | null;
  aiConfigured: boolean;
  currency: string;
  canSeeDrafts: boolean;
  onUseDraft: (text: string, channel: string) => void;
  /** When provided, a collapse button appears in the header (the rail can hide). */
  onCollapse?: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [insight, setInsight] = useState<Insight | null>(null);
  const kaishaName = useBranding().aiName || "Kaisha";

  const canRun = selection.mode === "conversation";

  async function run() {
    if (selection.mode !== "conversation" || loading) return;
    setLoading(true);
    try {
      const ref = conversationRef(selection.conv);
      const res = await fetch("/api/conversations/copilot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: ref.kind,
          customerKey: selection.conv.customerKey,
          channel: selection.conv.channel,
          sender: selection.conv.sender,
          sessionId: selection.conv.sessionId,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as Partial<Insight> & { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Couldn't analyse this conversation");
      setInsight({
        summary: d.summary ?? "",
        sentiment: (d.sentiment as Sentiment) ?? "neutral",
        nextAction: d.nextAction ?? "",
        suggestedChannel: d.suggestedChannel ?? "email",
        draftReply: d.draftReply ?? "",
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't analyse this conversation");
    } finally {
      setLoading(false);
    }
  }

  const sent = insight ? SENTIMENT[insight.sentiment] : null;
  // Computed from SQL values, not from the model — so it renders with AI off.
  const standing = context ? accountStanding(context) : null;

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center gap-2">
        <KaishaAvatar className="size-7 rounded-lg" />
        <div className="text-sm font-black">{kaishaName}</div>
        {onCollapse ? (
          <button
            type="button"
            onClick={onCollapse}
            title={`Collapse ${kaishaName}`}
            aria-label={`Collapse ${kaishaName}`}
            className="ml-auto inline-flex items-center gap-0.5 rounded p-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            collapse <RiArrowRightSLine className="size-4" />
          </button>
        ) : null}
      </div>

      <RailCard eyebrow="Thread summary">
        {!canRun ? (
          <p className="text-[12px] leading-[1.6] text-muted-foreground">Open a conversation to analyse it.</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {insight ? (
              <>
                {/* The two chips the mockup dropped. conversationCopilot still
                    computes both, and unrendered model output is just cost. */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {sent ? (
                    <Chip tone={sent.tone} dot className="px-1.5 py-0 text-[10.5px]" why="How the customer sounds in this thread">
                      {sent.label}
                    </Chip>
                  ) : null}
                  <Chip className="px-1.5 py-0 text-[10.5px]" why="The channel this reply is best sent on">
                    Reply by {chan(insight.suggestedChannel).label}
                  </Chip>
                </div>
                {insight.summary ? (
                  <p className="text-[12px] leading-[1.6] text-foreground">{insight.summary}</p>
                ) : null}
                {insight.nextAction ? (
                  <p className="text-[12px] leading-[1.6] text-muted-foreground">
                    <span className="font-bold text-foreground">Next best action.</span> {insight.nextAction}
                  </p>
                ) : null}
              </>
            ) : !aiConfigured ? (
              <p className="rounded-[7px] border border-dashed p-2.5 text-[11.5px] leading-[1.55] text-muted-foreground">
                Turn on AI in <span className="font-bold text-foreground">Settings → AI APIs</span> to get a summary and
                a drafted reply. The account facts below are computed from your order history either way.
              </p>
            ) : null}

            {/* Separate sentence, separate provenance: this one is arithmetic. */}
            {standing ? (
              <p className="text-[12px] leading-[1.6] text-muted-foreground">{standing}</p>
            ) : null}

            {insight ? (
              <p className="text-[10.5px] text-muted-foreground">AI can be wrong — always read before you send.</p>
            ) : null}
          </div>
        )}
      </RailCard>

      {canRun && aiConfigured ? (
        <RailCard
          eyebrow={<span className="text-chart-1">Suggested reply</span>}
          meta={
            <span title="Paid orders in this customer's history">
              {groundingCaption(context?.paidOrders ?? null, context?.lastOrderAt ?? null)}
            </span>
          }
          tone="info"
        >
          {!insight ? (
            <div className="flex flex-col gap-2">
              <p className="text-[12px] leading-[1.55] text-muted-foreground">
                Read the thread and draft a reply grounded in this account&apos;s order history.
              </p>
              <Button size="sm" className="w-full" onClick={run} disabled={loading}>
                {loading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiMagicLine className="size-4" />}
                {loading ? "Reading the thread…" : "Analyse conversation"}
              </Button>
            </div>
          ) : insight.draftReply ? (
            <div className="flex flex-col gap-2.5">
              <p className="whitespace-pre-wrap text-[12px] leading-[1.6] text-foreground">
                &ldquo;{insight.draftReply}&rdquo;
              </p>
              <div className="flex gap-1.5">
                <Button
                  size="xs"
                  className="flex-1"
                  onClick={() => {
                    onUseDraft(insight.draftReply, insight.suggestedChannel);
                    toast.success("Draft added to the composer — review before sending");
                  }}
                >
                  Use this draft ✓
                </Button>
                <Button size="xs" variant="outline" onClick={run} disabled={loading}>
                  {loading ? <RiLoader4Line className="size-3.5 animate-spin" /> : null}
                  Regenerate
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-[12px] leading-[1.55] text-muted-foreground">
              Nothing to draft from this thread yet.
            </p>
          )}
        </RailCard>
      ) : null}

      {context ? (
        <ContextRail context={context} currency={currency} canSeeDrafts={canSeeDrafts} />
      ) : (
        <RailCard eyebrow="Context">
          <p className="text-[12px] leading-[1.6] text-muted-foreground">
            Not linked to a contact yet — no order history to ground a reply in.
          </p>
        </RailCard>
      )}
    </div>
  );
}
