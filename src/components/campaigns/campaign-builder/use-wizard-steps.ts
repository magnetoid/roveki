"use client";

import { useMemo, useState } from "react";
import { channelMeta } from "@/lib/channels";
import { initialStepIndex, sendBlockedReason, sendControlLabel, type StepKey } from "@/lib/campaigns/builder-state";
import type { StepInfo } from "../builder/stepper";
import type { Campaign } from "@/db/schema";
import type { CampaignChannel } from "@/lib/campaigns/types";

/**
 * The wizard's step list, where the user is in it, and how far they may move.
 *
 * Two rules the rest of the builder depends on and neither is obvious:
 *
 * The list is DERIVED, not stored — Subject only exists for email, so switching
 * an email campaign to SMS removes a step. The position is therefore clamped at
 * render rather than corrected in an effect, which is what stops a channel
 * change stranding the index out of range.
 *
 * `visited` is the frontier. The strip lets you jump anywhere you have already
 * been, forward or back, but never onto ground you have not seen; only Next
 * moves the frontier, and only when the step on stage passes its own gate.
 */
export interface WizardSteps {
  steps: StepInfo[];
  stepIdx: number;
  visited: number;
  step: StepInfo;
  /** Whether the step on stage passes its gate. Review is the sum of the rest. */
  currentDone: boolean;
  /** Label for the header's Send control, which is visible from step one and so
   * has to say how many gates are still shut. */
  sendLabel: string;
  sendTitle: string | undefined;
  goTo: (i: number) => void;
  jumpTo: (key: StepKey) => void;
  next: () => void;
  back: () => void;
}

export function useWizardSteps(input: {
  campaign: Campaign;
  channel: CampaignChannel;
  channelReady: Record<CampaignChannel, boolean>;
  emailChannel: boolean;
  green: { audience: boolean; from: boolean; subject: boolean; content: boolean };
  issues: Record<string, string[] | undefined>;
  subject: string;
  abEnabled: boolean;
  audienceLabel: string;
  scheduleLabel: string;
  scheduleGreen: boolean;
  allGreen: boolean;
  sendMode: "now" | "later";
  scheduledAt: string;
  reachable: number | null;
}): WizardSteps {
  const {
    campaign, channel, channelReady, emailChannel, green, issues, subject, abEnabled,
    audienceLabel, scheduleLabel, scheduleGreen, allGreen, sendMode, scheduledAt, reachable,
  } = input;


  // ---- the wizard's step list (subject only exists for email) ------------
  const steps = useMemo<StepInfo[]>(() => {
    const subjectSummary = subject ? `“${subject.slice(0, 26)}${subject.length > 26 ? "…" : ""}”` : undefined;
    // A cell shows its summary when green and its FIRST open issue when not.
    // "Empty" told you the state you could already see from the grey circle;
    // "Write the message." tells you what it wants.
    const list: StepInfo[] = [
      {
        key: "audience",
        label: "Audience",
        done: green.audience,
        summary: reachable != null ? `${audienceLabel} · ${reachable}` : audienceLabel,
        blocker: issues.audience?.[0],
      },
      {
        key: "channel",
        label: "Channel",
        done: green.from,
        // "configured", not "verified": Resend's domain verification is checked
        // live and thrown away, and the SMTP/Google paths have no such concept
        // at all — this app cannot honestly claim a sender is verified.
        summary: `${channelMeta(channel).label} · sender configured`,
        blocker: issues.channel?.[0],
      },
    ];
    if (emailChannel)
      list.push({
        key: "subject",
        label: "Subject",
        done: green.subject,
        summary: abEnabled ? `${subjectSummary ?? "—"} · A/B on` : subjectSummary,
        blocker: issues.subject?.[0],
      });
    list.push({
      key: "content",
      label: emailChannel ? "Content" : "Message",
      done: green.content,
      summary: "Ready",
      blocker: issues.content?.[0],
    });
    list.push({
      key: "review",
      label: "Review & send",
      done: allGreen && scheduleGreen,
      summary: scheduleLabel,
      // Not a gate of its own: it is the sum of the four above plus a timing
      // choice, so it has nothing of its own to complain about.
      blocker: allGreen && !scheduleGreen ? "Pick a date and time." : undefined,
    });
    return list;
  }, [emailChannel, green, issues, allGreen, scheduleGreen, subject, abEnabled, channel, audienceLabel, reachable, scheduleLabel]);

  // Wizard position. Lazily seeded to the first unfinished step so reopening a
  // half-built draft resumes where the user left off (all-done → review step);
  // clamped at render so removing the Subject step (email → SMS) can't strand
  // the index out of range — no setState-in-effect needed for either.
  const [nav, setNav] = useState(() => {
    const idx = initialStepIndex(campaign, channelReady);
    return { idx, visited: idx };
  });
  const stepIdx = Math.min(nav.idx, steps.length - 1);
  // Highest step the user has reached — the stepper allows jumping back and
  // forward within visited ground, but never skipping unseen steps.
  const visited = Math.min(nav.visited, steps.length - 1);

  const step = steps[stepIdx];
  const currentDone = step.key === "review" ? allGreen && scheduleGreen : step.done;

  // The header's Send control. It is visible from step one, so it has to say
  // why it is locked: a disabled button that never explains itself reads as a
  // broken one. Review is excluded from the count — it is the sum of the other
  // steps, and counting it would report two steps left for one unwritten email.
  const gateSteps = steps.filter((s) => s.key !== "review");
  const needsTime = sendMode === "later" && !scheduledAt;
  const sendLabel = sendControlLabel(gateSteps, sendMode);
  const sendTitle = sendBlockedReason(gateSteps) ?? (needsTime ? "Pick a date and time to schedule this" : undefined);

  function goTo(i: number) {
    if (i <= Math.max(visited, stepIdx)) setNav((n) => ({ ...n, idx: i }));
  }
  function jumpTo(key: StepKey) {
    const i = steps.findIndex((s) => s.key === key);
    if (i !== -1) goTo(i);
  }
  function next() {
    if (stepIdx >= steps.length - 1 || !step.done) return;
    const i = stepIdx + 1;
    setNav((n) => ({ idx: i, visited: Math.max(n.visited, i) }));
  }
  function back() {
    setNav((n) => ({ ...n, idx: Math.max(0, stepIdx - 1) }));
  }

  return { steps, stepIdx, visited, step, currentDone, sendLabel, sendTitle, goTo, jumpTo, next, back };
}
