"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  RiArrowLeftLine,
  RiArrowRightLine,
  RiCheckLine,
  RiPencilLine,
  RiLoader4Line,
  RiSendPlaneLine,
  RiExternalLinkLine,
  RiMoreLine,
  RiArrowDownSLine,
} from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/modal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { Chip } from "@/components/briefing/chips";
import { channelMeta } from "@/lib/channels";
import { CAMPAIGN_STATUS_LABEL, type CampaignChannel, type CampaignStatus, type CampaignAbTest } from "@/lib/campaigns/types";
import {
  greenFor,
  stepIssues,
  initialStepIndex,
  templateWouldOverwrite,
  sendControlLabel,
  sendBlockedReason,
  type DraftView,
  type StepKey,
} from "@/lib/campaigns/builder-state";
import type { SendPlanFigures } from "@/lib/campaigns/send-plan";
import type { Campaign } from "@/db/schema";
import { BuilderStepper, type StepInfo } from "./builder/stepper";
import { SummaryRail } from "./builder/summary-rail";
import { SendPlanRail } from "./builder/send-plan-rail";
import { SAMPLES, type PreviewState, type PreviewWidth, type RealContact } from "./builder/message-preview";
import { AudienceStep, type SegmentOpt } from "./builder/steps/audience-step";
import { ChannelStep, type TemplateOpt } from "./builder/steps/channel-step";
import { SubjectStep } from "./builder/steps/subject-step";
import { ContentStep } from "./builder/steps/content-step";
import { ReviewStep } from "./builder/steps/review-step";
import { SubjectIdeas, DraftWithAi } from "./builder/ai-assist";

/**
 * Overflow menu for the wizard's step bar. Plain-React dropdown, not base-ui
 * Menu (see memory: base-ui's Menu crashes the page in this app) — and the same
 * pattern as the automation builder's toolbar menu, deliberately, since these
 * two full-screen builders sit side by side in the product.
 */
function BuilderMenu({ detailsHref, onRename }: { detailsHref: string; onRename: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <RiMoreLine className="size-4" />
        <span className="hidden sm:inline">More</span>
        <RiArrowDownSLine className={cn("size-3 transition-transform", open ? "rotate-180" : "")} />
      </Button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-1 w-52 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onRename();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-accent"
          >
            <RiPencilLine className="size-4 text-muted-foreground" /> Rename…
          </button>
          <Link
            href={detailsHref}
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-accent"
          >
            <RiExternalLinkLine className="size-4 text-muted-foreground" /> Campaign details
          </Link>
        </div>
      ) : null}
    </div>
  );
}

/** A live audience estimate, tagged with the audience it answers for (the
 * segment id, or -1 for a resend) so a result that arrived for a since-changed
 * segment is simply not shown. `suppressed` is null when the route didn't
 * compute one. */
interface AudienceCount {
  segmentId: number;
  total: number;
  reachable: number;
  suppressed: number | null;
}

/**
 * Full-screen campaign WIZARD: a step strip across the top (Audience → Channel
 * → Subject → Content → Review & send), one step on stage at a time with a
 * 340px rail beside it, Back/Next gated on the current step being valid — the
 * per-step gates (greenFor) mirror the server's validateForSend exactly, so the
 * flow can never walk past a state the server would reject. Every edit still
 * PATCHes the draft incrementally (nothing is lost by leaving), and reopening a
 * half-built draft fast-forwards to the first unfinished step. Non-email
 * channels skip the Subject step entirely.
 *
 * STILL TWO BARS. The wizard header below carries Exit / name / status on the
 * left and save-state / More / Send on the right; the step strip carries the
 * gates. The third bar this file used to warn about was a name field repeating
 * the breadcrumb directly above it — that is not what came back. The breadcrumb
 * stays the page title, the header is the campaign's chrome, and the step
 * strip's `trailing` slot (save state + pill + menu) emptied into the header,
 * where Send needs to sit: Send belongs where it is visible from step one,
 * saying how many gates are still shut, rather than appearing only once you
 * reach the last step.
 *
 * ONE Send control, and ONE schedule control (in the Send plan rail). Two of
 * either is two things free to disagree about what is about to happen.
 */
export function CampaignBuilder({
  campaign,
  segments,
  templates,
  channelReady,
  canSend,
  fromName,
  aiOn = false,
  attributionWindowDays,
  hasPublicUrl,
  sourceSubject = null,
}: {
  campaign: Campaign;
  segments: SegmentOpt[];
  templates: TemplateOpt[];
  channelReady: Record<CampaignChannel, boolean>;
  canSend: boolean;
  fromName: string;
  /** AI copy assist visible (aiConfigured server-side). Graceful-off. */
  aiOn?: boolean;
  /** getAttributionWindowDays() — read on the server so the rail states the
   *  REAL window (1–30, default 5) rather than a hard-coded number. */
  attributionWindowDays: number;
  /** publicBaseUrl() is set. When it isn't, the send has no unsubscribe link
   *  and no tracking at all, which the preview footer says out loud. */
  hasPublicUrl: boolean;
  /** Resend mode: the original campaign's subject, for the fresh-angle nudge. */
  sourceSubject?: string | null;
}) {
  const router = useRouter();
  const id = campaign.id;
  const isResend = campaign.audienceKind === "non_openers";

  // Editable draft state (seeded from the server row).
  const [name, setName] = useState(campaign.name);
  // Rename opens as a modal from the overflow menu. It edits a DRAFT copy: the
  // live `name` feeds SetBreadcrumb, so typing into it would rewrite the
  // breadcrumb keystroke by keystroke and leave it wrong if you cancelled.
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(campaign.name);
  const [channel, setChannel] = useState<CampaignChannel>(campaign.channel as CampaignChannel);
  const [segmentId, setSegmentId] = useState<number | null>(campaign.segmentId);
  const [subject, setSubject] = useState(campaign.subject ?? "");
  const [body, setBody] = useState(campaign.body ?? "");

  const ab0 = (campaign.abTest as CampaignAbTest | null) ?? null;
  const [abEnabled, setAbEnabled] = useState(Boolean(ab0?.enabled));
  const [subjectB, setSubjectB] = useState(ab0?.subjectB ?? "");
  const [samplePct, setSamplePct] = useState(ab0?.samplePct ?? 20);
  const [winnerMetric, setWinnerMetric] = useState<"opens" | "clicks">(ab0?.winnerMetric ?? "opens");
  const [decideAfterHours, setDecideAfterHours] = useState(ab0?.decideAfterHours ?? 24);

  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  // Carries its own segmentId so a stale result for a since-changed segment is
  // simply not shown — avoids a synchronous setState(null) reset in the effect.
  const [estimate, setEstimate] = useState<AudienceCount | null>(null);
  const [sendMode, setSendMode] = useState<"now" | "later">("now");
  const [scheduledAt, setScheduledAt] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingTemplate, setPendingTemplate] = useState<TemplateOpt | null>(null);
  const [sending, setSending] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sampleIdx, setSampleIdx] = useState(0);
  const [previewDark, setPreviewDark] = useState(false);
  const [previewWidth, setPreviewWidth] = useState<PreviewWidth>("desktop");
  const [realContact, setRealContact] = useState<RealContact | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  // The designer loads `design_doc` and IGNORES `body` whenever a project
  // exists, so an inline edit made after a designer session would be silently
  // discarded the next time the designer opened. Writing here therefore has to
  // drop the design — which is a real loss, so the Content step keeps the
  // editor locked behind one explicit "edit here instead" rather than
  // discovering it after the fact.
  const [designLive, setDesignLive] = useState(campaign.designDoc != null);
  const [confirmInline, setConfirmInline] = useState(false);

  // Preview with a real contact's data when one is picked, else a sample.
  const previewVars = realContact?.vars ?? SAMPLES[sampleIdx].vars;
  const preview: PreviewState = {
    sampleIdx,
    setSampleIdx,
    previewDark,
    setPreviewDark,
    previewWidth,
    setPreviewWidth,
    realContact,
    setRealContact,
  };

  const emailChannel = channel === "email";

  // ---- incremental save (PATCH only the changed keys) -------------------
  const save = useCallback(
    async (patch: Record<string, unknown>) => {
      setSaving(true);
      try {
        const res = await fetch(`/api/campaigns/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { error?: string };
          toast.error(d.error ?? "Couldn't save");
          return false;
        }
        setSavedAt(Date.now());
        return true;
      } finally {
        setSaving(false);
      }
    },
    [id],
  );

  // Persist the A/B block as one object whenever any of its fields settle.
  const saveAb = useCallback(
    (next: Partial<CampaignAbTest> & { enabled: boolean }) => {
      const payload: CampaignAbTest | null = next.enabled
        ? {
            enabled: true,
            subjectB: next.subjectB ?? subjectB,
            samplePct: next.samplePct ?? samplePct,
            winnerMetric: next.winnerMetric ?? winnerMetric,
            decideAfterHours: next.decideAfterHours ?? decideAfterHours,
          }
        : null;
      void save({ abTest: payload });
    },
    [save, subjectB, samplePct, winnerMetric, decideAfterHours],
  );

  // ---- live reachable-audience estimate --------------------------------
  // Segment mode: reachable in the chosen segment on this channel. Resend mode:
  // the source campaign's non-openers (keyed by the sentinel -1).
  useEffect(() => {
    const url = isResend
      ? campaign.sourceCampaignId
        ? `/api/campaigns/estimate?source=${campaign.sourceCampaignId}`
        : null
      : segmentId
        ? `/api/campaigns/estimate?segmentId=${segmentId}&channel=${channel}`
        : null;
    if (!url) return;
    const key = isResend ? -1 : segmentId!;
    let cancelled = false;
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { total: number; reachable: number; suppressed?: number } | null) => {
        if (!cancelled && d)
          setEstimate({
            segmentId: key,
            total: d.total,
            reachable: d.reachable,
            // Absent rather than zero when the route didn't compute one — "0
            // suppressed" and "not counted" are different answers.
            suppressed: d.suppressed ?? null,
          });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [segmentId, channel, isResend, campaign.sourceCampaignId]);

  // Only show an estimate that matches the current audience (segment id, or the
  // -1 sentinel for a resend).
  const shownEstimate = estimate && estimate.segmentId === (isResend ? -1 : segmentId) ? estimate : null;

  // ---- per-step gates (pure mirror of server validateForSend) ------------
  const draft: DraftView = {
    channel,
    isResend,
    sourceCampaignId: campaign.sourceCampaignId,
    segmentId,
    subject,
    body,
    abEnabled,
    subjectB,
    samplePct,
    decideAfterHours,
    channelReady,
  };
  const green = greenFor(draft);
  const issues = stepIssues(draft, green);

  // "later" needs a value; the future-time check happens at send (event handler,
  // where reading the clock is allowed) — never during render.
  const scheduleGreen = sendMode === "now" || Boolean(scheduledAt);
  const allGreen = green.audience && green.from && green.subject && green.content;

  const audienceLabel = isResend
    ? "Non-openers of the source campaign"
    : (segments.find((s) => s.id === segmentId)?.name ?? "No segment yet");
  const scheduleLabel = sendMode === "now" ? "Send immediately" : scheduledAt ? new Date(scheduledAt).toLocaleString() : "Pick a time";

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
        summary: shownEstimate ? `${audienceLabel} · ${shownEstimate.reachable}` : audienceLabel,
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
  }, [emailChannel, green, issues, allGreen, scheduleGreen, subject, abEnabled, channel, audienceLabel, shownEstimate, scheduleLabel]);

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

  // Writing inline replaces the designer's layout, so the save that carries the
  // first inline edit must clear design_doc with it — otherwise the designer
  // would reopen the old design and the typing would vanish.
  const inlineReplacesDesign = campaign.designDoc != null && !designLive;
  const saveBody = () => void save(inlineReplacesDesign ? { body, designDoc: null } : { body });

  const planFigures: SendPlanFigures = {
    channelLabel: channelMeta(channel).label,
    audiencePicked: isResend ? campaign.sourceCampaignId != null : segmentId != null,
    resend: isResend,
    total: shownEstimate?.total ?? null,
    reachable: shownEstimate?.reachable ?? null,
    suppressed: shownEstimate?.suppressed ?? null,
    attributionWindowDays,
  };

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

  function pickChannel(c: CampaignChannel) {
    if (!channelReady[c] || isResend) return;
    setChannel(c);
    // Leaving email must clear the A/B config with it: the Subject step (the
    // only A/B UI) doesn't exist off-email, so a stale enabled A/B would fail
    // validateForSend with no visible control to fix it — Send would be
    // permanently disabled.
    if (c !== "email" && abEnabled) {
      setAbEnabled(false);
      void save({ channel: c, abTest: null });
    } else {
      void save({ channel: c });
    }
  }

  /**
   * Loading a template REPLACES the subject and body. Ask first when that would
   * throw away work: the template picker sits on the Channel step, two steps
   * before Content, so it is easy to reach it after an email is already
   * designed — and the overwrite used to be silent, immediate, saved to the
   * server, and unundoable. Nothing to confirm when the draft is still empty.
   */
  function applyTemplate(t: TemplateOpt) {
    if (templateWouldOverwrite({ body, subject }, { body: t.body, subject: t.subject })) {
      setPendingTemplate(t);
      return;
    }
    loadTemplate(t);
  }
  function loadTemplate(t: TemplateOpt) {
    if (t.subject) setSubject(t.subject);
    setBody(t.body);
    void save({ templateId: t.id, subject: t.subject ?? subject, body: t.body });
    toast.success(`Loaded “${t.name}”`);
  }

  function insertMerge(token: string) {
    const el = bodyRef.current;
    if (!el) {
      const next = body + token;
      setBody(next);
      void save({ body: next });
      return;
    }
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const nextBody = body.slice(0, start) + token + body.slice(end);
    setBody(nextBody);
    void save({ body: nextBody });
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = start + token.length;
    });
  }

  async function sendTest() {
    setTesting(true);
    try {
      // Persist the current body first so the test reflects what's on screen —
      // including dropping the design doc when the body is now written inline,
      // or the test would render the designer's old layout instead.
      await save(inlineReplacesDesign ? { subject, body, designDoc: null } : { subject, body });
      const res = await fetch(`/api/campaigns/${id}/test`, { method: "POST" });
      if (res.ok) toast.success("Test sent to your email");
      else {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(d.error ?? "Couldn't send test");
      }
    } finally {
      setTesting(false);
    }
  }

  async function doSend(when: string | null) {
    setSending(true);
    try {
      const res = await fetch(`/api/campaigns/${id}/schedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(when ? { scheduledAt: new Date(when).toISOString() } : {}),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; recipients?: number; error?: string };
      if (!res.ok || !d.ok) {
        toast.error(d.error ?? "Couldn't send");
        return;
      }
      toast.success(when ? "Campaign scheduled" : `Sending to ${d.recipients ?? 0} recipients`);
      router.push(`/campaigns/${id}`);
    } finally {
      setSending(false);
    }
  }

  function requestSend() {
    if (!allGreen) {
      toast.error("Finish every step before sending");
      return;
    }
    if (sendMode === "later" && (!scheduledAt || new Date(scheduledAt).getTime() <= Date.now())) {
      toast.error("Pick a future date and time");
      return;
    }
    setConfirmOpen(true);
  }

  const savedLabel = saving ? "Saving…" : savedAt ? "Saved" : "";

  function openRename() {
    setDraftName(name);
    setEditingName(true);
  }
  function commitRename() {
    const next = draftName.trim();
    setEditingName(false);
    if (!next || next === name) return;
    setName(next);
    void save({ name: next });
  }

  // Warnings surfaced on the review step (non-blocking).
  const reviewWarnings: string[] = [];
  if (abEnabled && emailChannel && shownEstimate && shownEstimate.reachable < 8)
    reviewWarnings.push("Audience is under 8 — the A/B test will be skipped and everyone gets subject A.");
  if (shownEstimate && shownEstimate.reachable === 0)
    reviewWarnings.push("No reachable recipients on this channel right now — nothing will send.");

  const abSummary =
    abEnabled && emailChannel
      ? `A/B · B: “${subjectB}” · ${samplePct}% sample · winner by ${winnerMetric} after ${decideAfterHours}h`
      : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* The top-bar breadcrumb ("Campaigns / {name} / Build") is the back-link
          and title — publish the live name so renames update it instantly. */}
      <SetBreadcrumb path={`/campaigns/${id}`} label={name.trim() || "Untitled campaign"} />

      {/* Wizard header: what this is on the left, what you can do to it on the
          right. Send lives here rather than in the footer so it is visible —
          and explains itself — from the first step. */}
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-[10px] sm:px-4">
        <Link
          href={`/campaigns/${id}`}
          className="shrink-0 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
        >
          ← Exit
        </Link>
        <span className="h-4 w-px shrink-0 bg-border" aria-hidden />
        <span className="min-w-0 truncate text-[14px] font-black">{name.trim() || "Untitled campaign"}</span>
        {/* Always "Draft" here — the page redirects any other status away — but
            read from the label map rather than typed, so it stays true if that
            ever changes. */}
        <Chip tone="neutral">{CAMPAIGN_STATUS_LABEL[campaign.status as CampaignStatus]}</Chip>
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
          <BuilderMenu detailsHref={`/campaigns/${id}`} onRename={openRename} />
          {canSend ? (
            // The title sits on the WRAPPER: a disabled button has
            // pointer-events:none, so a title on the button itself would never
            // be shown — and the tooltip is the half that names the step.
            <span title={sendTitle} className="inline-flex">
              <Button onClick={requestSend} disabled={!allGreen || sending || needsTime}>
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

      <BuilderStepper steps={steps} stepIdx={stepIdx} visited={visited} onGo={goTo} />

      {/* Stage + rail: 1fr / 340px on lg+, divided by the stage's right border;
          below lg the rail drops under the stage rather than disappearing. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid items-start lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 px-[22px] py-5 lg:border-r">
            <div className="mx-auto w-full max-w-3xl space-y-5">
              {step.key === "audience" ? (
                <AudienceStep
                  isResend={isResend}
                  segments={segments}
                  segmentId={segmentId}
                  channel={channel}
                  estimate={shownEstimate}
                  issues={issues.audience}
                  onPick={(v, segName) => {
                    setSegmentId(v);
                    void save({ segmentId: v, segmentName: segName });
                  }}
                />
              ) : null}

              {step.key === "channel" ? (
                <ChannelStep
                  channel={channel}
                  channelReady={channelReady}
                  isResend={isResend}
                  templates={templates}
                  issues={issues.channel}
                  onPickChannel={pickChannel}
                  onApplyTemplate={applyTemplate}
                />
              ) : null}

              {step.key === "subject" ? (
                <SubjectStep
                  subject={subject}
                  setSubject={setSubject}
                  saveSubject={() => void save({ subject })}
                  abEnabled={abEnabled}
                  setAbEnabled={setAbEnabled}
                  subjectB={subjectB}
                  setSubjectB={setSubjectB}
                  samplePct={samplePct}
                  setSamplePct={setSamplePct}
                  winnerMetric={winnerMetric}
                  setWinnerMetric={setWinnerMetric}
                  decideAfterHours={decideAfterHours}
                  setDecideAfterHours={setDecideAfterHours}
                  saveAb={saveAb}
                  issues={issues.subject}
                  resendNudge={
                    isResend && sourceSubject && subject.trim() === sourceSubject.trim()
                      ? "Same subject as the original — change it so the resend earns a second look."
                      : null
                  }
                  aiSlot={
                    aiOn ? (
                      <SubjectIdeas
                        campaignId={id}
                        campaignName={name}
                        currentSubject={subject}
                        audienceName={audienceLabel}
                        bodyText={body ? body.replace(/<[^>]+>/g, " ").slice(0, 500) : undefined}
                        mode={isResend ? "resend" : abEnabled ? "ab" : "fresh"}
                        onApply={(s) => {
                          if (abEnabled && subject.trim()) {
                            setSubjectB(s);
                            saveAb({ enabled: true, subjectB: s });
                          } else {
                            setSubject(s);
                            void save({ subject: s });
                          }
                        }}
                      />
                    ) : null
                  }
                />
              ) : null}

              {step.key === "content" ? (
                <ContentStep
                  campaignId={id}
                  emailChannel={emailChannel}
                  body={body}
                  setBody={setBody}
                  saveBody={saveBody}
                  insertMerge={insertMerge}
                  bodyRef={bodyRef}
                  testing={testing}
                  sendTest={sendTest}
                  issues={issues.content}
                  designLocked={designLive}
                  onEditInline={() => setConfirmInline(true)}
                  aiSlot={
                    aiOn && emailChannel && !body.trim() ? (
                      <DraftWithAi
                        campaignId={id}
                        campaignName={name}
                        audienceName={audienceLabel}
                        onApply={(d) => {
                          setSubject((cur) => cur.trim() || d.subject);
                          setBody(d.html);
                          // designDoc null → the designer legacy-imports the draft.
                          void save({ subject: subject.trim() || d.subject, body: d.html, designDoc: null });
                        }}
                      />
                    ) : null
                  }
                />
              ) : null}

              {step.key === "review" ? (
                <ReviewStep
                  isResend={isResend}
                  audienceLabel={audienceLabel}
                  estimate={shownEstimate}
                  channel={channel}
                  subject={subject}
                  abSummary={abSummary}
                  body={body}
                  fromName={fromName}
                  preview={preview}
                  previewVars={previewVars}
                  scheduleLabel={scheduleLabel}
                  warnings={reviewWarnings}
                  testing={testing}
                  sendTest={sendTest}
                  onJump={jumpTo}
                />
              ) : null}
            </div>
          </div>

          {/* Two rails, one column. Before there is a message, the draft's own
              summary is the useful thing in 340px; from the Content step on it
              is the message and what sending it will do. */}
          <aside className="border-t bg-muted/30 px-5 py-[18px] lg:sticky lg:top-0 lg:border-t-0">
            {step.key === "content" || step.key === "review" ? (
              <SendPlanRail
                showPreview={step.key === "content"}
                emailChannel={emailChannel}
                subject={subject}
                body={body}
                fromName={fromName}
                hasPublicUrl={hasPublicUrl}
                preview={preview}
                previewVars={previewVars}
                figures={planFigures}
                sendMode={sendMode}
                setSendMode={setSendMode}
                scheduledAt={scheduledAt}
                setScheduledAt={setScheduledAt}
                scheduleLabel={scheduleLabel}
              />
            ) : (
              <SummaryRail
                audienceLabel={audienceLabel}
                estimate={shownEstimate}
                channel={channel}
                subject={subject}
                abEnabled={abEnabled && emailChannel}
                scheduleLabel={scheduleLabel}
                green={green}
                issues={issues}
                onJump={jumpTo}
              />
            )}
          </aside>
        </div>
      </div>

      {/* Wizard navigation. The strip above cannot advance past `visited`, so
          dropping this bar would make forward progress impossible on a fresh
          draft. Its Send button did move out: it now sits in the header, where
          it is visible from step one instead of appearing at the end. */}
      <footer className="flex shrink-0 flex-wrap items-center gap-3 border-t bg-background/95 px-4 py-3">
        <Button variant="outline" onClick={back} className={stepIdx === 0 ? "invisible" : ""}>
          <RiArrowLeftLine className="size-4" /> Back
        </Button>
        <span className="text-xs text-muted-foreground">
          Step {stepIdx + 1} of {steps.length}
          {shownEstimate ? <span className="hidden sm:inline"> · {shownEstimate.reachable} recipients</span> : null}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {step.key !== "review" ? (
            <Button onClick={next} disabled={!currentDone}>
              Next: {steps[Math.min(stepIdx + 1, steps.length - 1)].label} <RiArrowRightLine className="size-4" />
            </Button>
          ) : null}
        </div>
      </footer>

      <ConfirmDialog
        open={confirmInline}
        title="Replace the design with plain text?"
        confirmLabel="Edit here"
        destructive
        description={
          <span>
            This email was built in the visual designer, and the designer reopens that layout — not what you type here.
            Writing inline drops the saved design, and that can&rsquo;t be undone.
          </span>
        }
        onConfirm={() => setDesignLive(false)}
        onClose={() => setConfirmInline(false)}
      />

      <ConfirmDialog
        open={Boolean(pendingTemplate)}
        title="Replace the message with this template?"
        confirmLabel="Replace"
        destructive
        description={
          <span>
            “{pendingTemplate?.name}” will overwrite{" "}
            {body.trim() ? (emailChannel ? "the email you've designed" : "the message you've written") : "your subject line"}
            {body.trim() && pendingTemplate?.subject && subject.trim() ? " and your subject line" : ""}. This can&rsquo;t be
            undone.
          </span>
        }
        onConfirm={() => {
          if (pendingTemplate) loadTemplate(pendingTemplate);
          setPendingTemplate(null);
        }}
        onClose={() => setPendingTemplate(null)}
      />

      <Modal open={editingName} onClose={() => setEditingName(false)} size="sm">
        <ModalHeader
          title="Rename campaign"
          description="Internal only — recipients never see it."
          onClose={() => setEditingName(false)}
        />
        <ModalBody>
          <div className="flex items-center gap-2">
            <input
              autoFocus
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename();
                if (e.key === "Escape") setEditingName(false);
              }}
              className="min-w-0 flex-1 rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button size="sm" className="gap-1.5" onClick={commitRename}>
              <RiPencilLine className="size-4" /> Save
            </Button>
          </div>
        </ModalBody>
      </Modal>

      {/* Final confirmation (review is a step; this is just the last safety) */}
      <ConfirmDialog
        open={confirmOpen}
        title={sendMode === "later" ? "Schedule this campaign?" : "Send this campaign now?"}
        confirmLabel={sendMode === "later" ? "Confirm & schedule" : "Send now"}
        description={
          <span>
            {sendMode === "later" && scheduledAt
              ? `Scheduled for ${new Date(scheduledAt).toLocaleString()}. `
              : "Sending starts immediately. "}
            {shownEstimate ? `About ${shownEstimate.reachable} reachable recipients on ${channelMeta(channel).label}.` : ""}
          </span>
        }
        onConfirm={() => doSend(sendMode === "later" ? scheduledAt : null)}
        onClose={() => setConfirmOpen(false)}
      />
    </div>
  );
}
