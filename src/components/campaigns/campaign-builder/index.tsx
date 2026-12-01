"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { channelMeta } from "@/lib/channels";
import { type CampaignChannel, type CampaignAbTest } from "@/lib/campaigns/types";
import { greenFor, stepIssues, templateWouldOverwrite, type DraftView } from "@/lib/campaigns/builder-state";
import type { SendPlanFigures } from "@/lib/campaigns/send-plan";
import type { Campaign } from "@/db/schema";
import { BuilderStepper } from "../builder/stepper";
import { SummaryRail } from "../builder/summary-rail";
import { SendPlanRail } from "../builder/send-plan-rail";
import { SAMPLES, type PreviewState, type PreviewWidth, type RealContact } from "../builder/message-preview";
import { AudienceStep, type SegmentOpt } from "../builder/steps/audience-step";
import { ChannelStep, type TemplateOpt } from "../builder/steps/channel-step";
import { SubjectStep } from "../builder/steps/subject-step";
import { ContentStep } from "../builder/steps/content-step";
import { ReviewStep } from "../builder/steps/review-step";
import { BuilderDialogs } from "./builder-dialogs";
import { WizardFooter } from "./wizard-footer";
import { WizardHeader } from "./wizard-header";
import { SubjectIdeas, DraftWithAi } from "../builder/ai-assist";
import { useAudienceEstimate } from "./use-audience-estimate";
import { useWizardSteps } from "./use-wizard-steps";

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
  bookPreviewVars,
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
  /** Dynamic newsletters: the books block's values for a reader with no
   *  orders (the first picks), so every preview shows real books. Per-reader
   *  books are checked in the designer's "Check a reader". */
  bookPreviewVars?: Record<string, string>;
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
  const previewVars = { ...bookPreviewVars, ...(realContact?.vars ?? SAMPLES[sampleIdx].vars) };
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

  // How many people this would actually reach. Null unless it matches the
  // CURRENT audience — a stale count is a number the operator would act on.
  const shownEstimate = useAudienceEstimate({
    isResend,
    sourceCampaignId: campaign.sourceCampaignId,
    segmentId,
    channel,
  });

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
  // The wizard's step list, where we are in it, and how far we may move.
  const { steps, stepIdx, visited, step, currentDone, sendLabel, sendTitle, goTo, jumpTo, next, back } =
    useWizardSteps({
      campaign,
      channel,
      channelReady,
      emailChannel,
      green,
      issues,
      subject,
      abEnabled,
      audienceLabel,
      scheduleLabel,
      scheduleGreen,
      allGreen,
      sendMode,
      scheduledAt,
      reachable: shownEstimate?.reachable ?? null,
    });
  const needsTime = sendMode === "later" && !scheduledAt;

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

      <WizardHeader
        id={id}
        name={name}
        status={campaign.status}
        saving={saving}
        savedLabel={savedLabel}
        canSend={canSend}
        sending={sending}
        sendLabel={sendLabel}
        sendTitle={sendTitle}
        sendDisabled={!allGreen || sending || needsTime}
        onSend={requestSend}
        onRename={openRename}
      />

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

      <WizardFooter
        stepIdx={stepIdx}
        stepCount={steps.length}
        nextLabel={step.key !== "review" ? steps[Math.min(stepIdx + 1, steps.length - 1)].label : null}
        currentDone={currentDone}
        reachable={shownEstimate?.reachable ?? null}
        onBack={back}
        onNext={next}
      />

      <BuilderDialogs
        confirmInline={confirmInline}
        setConfirmInline={setConfirmInline}
        onDropDesign={() => setDesignLive(false)}
        pendingTemplate={pendingTemplate}
        setPendingTemplate={setPendingTemplate}
        onLoadTemplate={loadTemplate}
        body={body}
        subject={subject}
        emailChannel={emailChannel}
        editingName={editingName}
        setEditingName={setEditingName}
        draftName={draftName}
        setDraftName={setDraftName}
        commitRename={commitRename}
        confirmOpen={confirmOpen}
        setConfirmOpen={setConfirmOpen}
        sendMode={sendMode}
        scheduledAt={scheduledAt}
        reachable={shownEstimate?.reachable ?? null}
        channel={channel}
        onSend={doSend}
      />
    </div>
  );
}
