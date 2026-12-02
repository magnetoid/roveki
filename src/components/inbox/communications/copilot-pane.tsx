"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ChevronRightIcon, LoaderCircleIcon, SparklesIcon, WandSparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RailCard } from "@/components/briefing/notices";
import { Chip } from "@/components/briefing/chips";
import type { Tone } from "@/components/briefing/tone";
import { useStoreOn } from "@/components/plugins-provider";
import { channelMeta as chan } from "@/lib/channels";
import type { ConversationContext } from "@/lib/messaging/inbox";
import { accountStanding, groundingCaption } from "@/lib/messaging/inbox-copy";
import type { Sentiment } from "@/lib/crm/conversation-copilot";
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
  const storeOn = useStoreOn();
  // Reorder standing and order grounding are store figures: absent while the store is off.
  const standing = context && storeOn ? accountStanding(context) : null;

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center gap-2">
        <span className="flex size-7 items-center justify-center rounded-lg bg-violet-500/10 text-violet-500">
          <SparklesIcon className="size-4" />
        </span>
        <div className="text-sm font-semibold">AI copilot</div>
        {onCollapse ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onCollapse}
            title="Collapse the AI copilot"
            aria-label="Collapse the AI copilot"
            className="ml-auto text-muted-foreground"
          >
            collapse <ChevronRightIcon className="size-4" />
          </Button>
        ) : null}
      </div>

      <RailCard eyebrow="Thread summary">
        {!canRun ? (
          <p className="text-xs leading-[1.6] text-muted-foreground">Open a conversation to analyse it.</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {insight ? (
              <>
                {/* The two chips the mockup dropped. conversationCopilot still
                    computes both, and unrendered model output is just cost. */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {sent ? (
                    <Chip tone={sent.tone} dot className="px-1.5 py-0 text-2xs" why="How the customer sounds in this thread">
                      {sent.label}
                    </Chip>
                  ) : null}
                  <Chip className="px-1.5 py-0 text-2xs" why="The channel this reply is best sent on">
                    Reply by {chan(insight.suggestedChannel).label}
                  </Chip>
                </div>
                {insight.summary ? (
                  <p className="text-xs leading-[1.6] text-foreground">{insight.summary}</p>
                ) : null}
                {insight.nextAction ? (
                  <p className="text-xs leading-[1.6] text-muted-foreground">
                    <span className="font-medium text-foreground">Next best action.</span> {insight.nextAction}
                  </p>
                ) : null}
              </>
            ) : !aiConfigured ? (
              <p className="rounded-lg border border-dashed p-2.5 text-xs leading-[1.55] text-muted-foreground">
                Turn on AI in <span className="font-medium text-foreground">Settings → AI APIs</span> to get a summary and
                a drafted reply. {storeOn ? "The account facts below are computed from your order history either way." : null}
              </p>
            ) : null}

            {/* Separate sentence, separate provenance: this one is arithmetic. */}
            {standing ? (
              <p className="text-xs leading-[1.6] text-muted-foreground">{standing}</p>
            ) : null}

            {insight ? (
              <p className="text-2xs text-muted-foreground">AI can be wrong — always read before you send.</p>
            ) : null}
          </div>
        )}
      </RailCard>

      {canRun && aiConfigured ? (
        <RailCard
          eyebrow={<span className="text-chart-1">Suggested reply</span>}
          meta={
            storeOn ? (
              <span title="Paid orders in this customer's history">
                {groundingCaption(context?.paidOrders ?? null, context?.lastOrderAt ?? null)}
              </span>
            ) : undefined
          }
          tone="info"
        >
          {!insight ? (
            <div className="flex flex-col gap-2">
              <p className="text-xs leading-[1.55] text-muted-foreground">
                Read the thread and draft a reply{storeOn ? " grounded in this account\u2019s order history" : ""}.
              </p>
              <Button size="sm" className="w-full" onClick={run} disabled={loading}>
                {loading ? <LoaderCircleIcon className="size-4 animate-spin" /> : <WandSparklesIcon className="size-4" />}
                {loading ? "Reading the thread…" : "Analyse conversation"}
              </Button>
            </div>
          ) : insight.draftReply ? (
            <div className="flex flex-col gap-2.5">
              <p className="whitespace-pre-wrap text-xs leading-[1.6] text-foreground">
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
                  {loading ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : null}
                  Regenerate
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-xs leading-[1.55] text-muted-foreground">
              Nothing to draft from this thread yet.
            </p>
          )}
        </RailCard>
      ) : null}

      {context ? (
        <ContextRail context={context} currency={currency} canSeeDrafts={canSeeDrafts} />
      ) : (
        <RailCard eyebrow="Context">
          <p className="text-xs leading-[1.6] text-muted-foreground">
            Not linked to a contact yet — no order history to ground a reply in.
          </p>
        </RailCard>
      )}
    </div>
  );
}
