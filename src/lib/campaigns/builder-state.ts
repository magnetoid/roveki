import {
  AB_SAMPLE_MIN,
  AB_SAMPLE_MAX,
  AB_DECIDE_HOURS_MIN,
  AB_DECIDE_HOURS_MAX,
  SMS_MAX_LEN,
  type CampaignChannel,
  type CampaignAbTest,
} from "@/lib/campaigns/types";

/**
 * Pure wizard-state helpers for the campaign builder. No DB, no React — the
 * per-step "green" gates and their human-readable issues live here so the
 * client wizard and unit tests share one implementation that mirrors the
 * server's validateForSend.
 */

export type StepKey = "audience" | "channel" | "subject" | "content" | "review";

/** The slice of draft state the gates read — kept structural so both the live
 * wizard state and a raw campaigns row can produce one. */
export interface DraftView {
  channel: CampaignChannel;
  isResend: boolean;
  sourceCampaignId: number | null;
  segmentId: number | null;
  subject: string;
  body: string;
  abEnabled: boolean;
  subjectB: string;
  samplePct: number;
  decideAfterHours: number;
  channelReady: Record<CampaignChannel, boolean>;
}

export interface StepGreen {
  audience: boolean;
  from: boolean;
  subject: boolean;
  content: boolean;
}

/** Per-step gate — the client mirror of validateForSend.
 *
 * A/B state is considered ONLY on the email channel: the A/B config UI lives on
 * the Subject step, which doesn't exist for SMS/WhatsApp — if a stale
 * abEnabled could fail the subject gate there, the wizard would be permanently
 * unfinishable with no visible reason (the exact wedge this replaces). */
export function greenFor(d: DraftView): StepGreen {
  const email = d.channel === "email";
  const audience = d.isResend ? d.sourceCampaignId !== null : d.segmentId !== null;
  const from = Boolean(d.channel) && d.channelReady[d.channel];
  const subjectOk = email ? d.subject.trim().length > 0 : true;
  const content = d.body.trim().length > 0 && (email || d.body.length <= SMS_MAX_LEN);
  const abActive = d.abEnabled && email;
  const abOk =
    !abActive ||
    (d.subjectB.trim().length > 0 &&
      d.subjectB.trim() !== d.subject.trim() &&
      d.samplePct >= AB_SAMPLE_MIN &&
      d.samplePct <= AB_SAMPLE_MAX &&
      Number.isInteger(d.decideAfterHours) &&
      d.decideAfterHours >= AB_DECIDE_HOURS_MIN &&
      d.decideAfterHours <= AB_DECIDE_HOURS_MAX);
  return { audience, from, subject: subjectOk && abOk, content };
}

/** Human strings for each unfinished step — what the inline hints and the
 * summary rail show instead of a bare red dot. Empty array = step is green. */
export function stepIssues(d: DraftView, green: StepGreen): Partial<Record<StepKey, string[]>> {
  const issues: Partial<Record<StepKey, string[]>> = {};
  const email = d.channel === "email";

  if (!green.audience) {
    issues.audience = [d.isResend ? "The source campaign is missing." : "Pick a segment to send to."];
  }
  if (!green.from) {
    issues.channel = [
      d.channel && !d.channelReady[d.channel]
        ? "This channel isn't configured — set it up in Settings → Connectors."
        : "Pick a channel.",
    ];
  }
  if (!green.subject && email) {
    const list: string[] = [];
    if (!d.subject.trim()) list.push("Add a subject line.");
    if (d.abEnabled) {
      if (!d.subjectB.trim()) list.push("Add subject B for the A/B test.");
      else if (d.subjectB.trim() === d.subject.trim()) list.push("Subject B must differ from subject A.");
      if (d.samplePct < AB_SAMPLE_MIN || d.samplePct > AB_SAMPLE_MAX)
        list.push(`A/B sample must be ${AB_SAMPLE_MIN}–${AB_SAMPLE_MAX}%.`);
      if (
        !Number.isInteger(d.decideAfterHours) ||
        d.decideAfterHours < AB_DECIDE_HOURS_MIN ||
        d.decideAfterHours > AB_DECIDE_HOURS_MAX
      )
        list.push(`Decide-after must be ${AB_DECIDE_HOURS_MIN}–${AB_DECIDE_HOURS_MAX} hours.`);
    }
    if (list.length) issues.subject = list;
  }
  if (!green.content) {
    issues.content = [
      !d.body.trim()
        ? email
          ? "Design the email in the visual editor."
          : "Write the message."
        : `Message is over ${SMS_MAX_LEN} characters.`,
    ];
  }
  return issues;
}

/**
 * Would loading this template throw away work the user has already done?
 *
 * The template picker sits on the Channel step, two steps BEFORE Content, so it
 * is easy to reach after an email is already designed — and loading one
 * replaces the subject and body outright, saves that to the server, and cannot
 * be undone. It used to do all of that silently. True here means the wizard
 * asks first.
 *
 * Whitespace-insensitive, and false when the content is already identical:
 * re-picking the template you are currently using destroys nothing, so an "are
 * you sure" there would be noise that teaches people to click through the one
 * that matters.
 */
export function templateWouldOverwrite(
  current: { body: string; subject?: string },
  template: { body: string; subject?: string | null },
): boolean {
  const bodyLost = current.body.trim().length > 0 && current.body.trim() !== template.body.trim();
  // The SUBJECT counts too. Loading a template sets `subject` whenever the
  // template has one, so a subject someone had written — possibly the one the
  // AI assistant just generated for them — was replaced and saved with no
  // prompt, even when the body was still empty and nothing else was at stake.
  const tplSubject = (template.subject ?? "").trim();
  const curSubject = (current.subject ?? "").trim();
  const subjectLost = tplSubject.length > 0 && curSubject.length > 0 && curSubject !== tplSubject;
  return bodyLost || subjectLost;
}

/** Minimal structural view of a campaigns row (avoids importing drizzle types
 * into a pure module — the DB `Campaign` type satisfies this). */
export interface DraftRowLike {
  channel: string;
  audienceKind: string | null;
  sourceCampaignId: number | null;
  segmentId: number | null;
  subject: string | null;
  body: string | null;
  abTest: unknown;
}

/** Where a reopened draft should land: the first step the server row leaves
 * unfinished (all finished → the review step). A one-shot approximation of the
 * live green gates, evaluated before any client state exists — the live gates
 * still guard Next/Send, so an optimistic answer here can't unlock anything. */
export function initialStepIndex(c: DraftRowLike, ready: Record<CampaignChannel, boolean>): number {
  const ch = c.channel as CampaignChannel;
  const email = ch === "email";
  const ab = (c.abTest as CampaignAbTest | null) ?? null;
  const audience = c.audienceKind === "non_openers" ? Boolean(c.sourceCampaignId) : Boolean(c.segmentId);
  const from = Boolean(ch) && ready[ch];
  const subjectOk =
    (email ? Boolean(c.subject?.trim()) : true) && (!email || !ab?.enabled || Boolean(ab.subjectB?.trim()));
  const content = Boolean(c.body?.trim()) && (email || (c.body ?? "").length <= SMS_MAX_LEN);
  const done = email ? [audience, from, subjectOk, content] : [audience, from, content];
  const first = done.findIndex((d) => !d);
  return first === -1 ? done.length : first;
}
