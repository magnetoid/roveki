import { test } from "node:test";
import assert from "node:assert/strict";
import {
  greenFor,
  stepIssues,
  initialStepIndex,
  templateWouldOverwrite,
  stepsLeft,
  firstBlockedStep,
  sendControlLabel,
  sendBlockedReason,
  type DraftView,
} from "./builder-state";
import { SMS_MAX_LEN } from "./types";

/**
 * The wizard's per-step gates — the client mirror of validateForSend. The
 * A/B-on-SMS case is the regression pinned here: a stale enabled A/B config
 * must never fail a step the channel doesn't even show (the pre-fix builder
 * left Send permanently disabled with no way to turn A/B off).
 */
const ready = { email: true, sms: true, whatsapp: false } as const;

const base: DraftView = {
  channel: "email",
  isResend: false,
  sourceCampaignId: null,
  segmentId: 5,
  subject: "Hello",
  body: "<p>Hi</p>",
  abEnabled: false,
  subjectB: "",
  samplePct: 20,
  decideAfterHours: 24,
  channelReady: { ...ready },
};

test("a complete email draft is green on every step", () => {
  const g = greenFor(base);
  assert.deepEqual(g, { audience: true, from: true, subject: true, content: true });
  assert.deepEqual(stepIssues(base, g), {});
});

test("email needs a subject; SMS does not", () => {
  assert.equal(greenFor({ ...base, subject: " " }).subject, false);
  assert.equal(greenFor({ ...base, channel: "sms", subject: "" }).subject, true);
});

test("REGRESSION: stale enabled A/B never blocks a non-email channel", () => {
  // A/B enabled with an invalid config (no subject B), then channel switched
  // to SMS — the Subject step is gone, so the gate must not consult A/B.
  const d: DraftView = { ...base, channel: "sms", abEnabled: true, subjectB: "" };
  const g = greenFor(d);
  assert.equal(g.subject, true, "subject gate must ignore A/B off-email");
  assert.equal(g.audience && g.from && g.subject && g.content, true, "draft must be sendable");
});

test("A/B on email enforces subject B, distinctness and bounds", () => {
  const ab: DraftView = { ...base, abEnabled: true, subjectB: "" };
  assert.equal(greenFor(ab).subject, false);
  assert.equal(greenFor({ ...ab, subjectB: "Hello" }).subject, false); // same as A
  assert.equal(greenFor({ ...ab, subjectB: "Other" }).subject, true);
  assert.equal(greenFor({ ...ab, subjectB: "Other", samplePct: 3 }).subject, false);
  assert.equal(greenFor({ ...ab, subjectB: "Other", decideAfterHours: 500 }).subject, false);
});

test("SMS over the length cap fails content with a specific issue", () => {
  const d: DraftView = { ...base, channel: "sms", body: "x".repeat(SMS_MAX_LEN + 1) };
  const g = greenFor(d);
  assert.equal(g.content, false);
  assert.match(stepIssues(d, g).content![0], /over 1600/);
});

test("unconfigured channel fails 'from' and points at Connectors", () => {
  const d: DraftView = { ...base, channel: "whatsapp" };
  const g = greenFor(d);
  assert.equal(g.from, false);
  assert.match(stepIssues(d, g).channel![0], /Settings → Connectors/);
});

test("resend audience is green from the source campaign, not a segment", () => {
  const d: DraftView = { ...base, isResend: true, segmentId: null, sourceCampaignId: 9 };
  assert.equal(greenFor(d).audience, true);
  assert.equal(greenFor({ ...d, sourceCampaignId: null }).audience, false);
});

test("initialStepIndex fast-forwards to the first unfinished step", () => {
  const row = {
    channel: "email",
    audienceKind: "segment",
    sourceCampaignId: null,
    segmentId: 5,
    subject: "Hi",
    body: "<p>x</p>",
    abTest: null,
  };
  // Everything done → the step AFTER content (= review).
  assert.equal(initialStepIndex(row, { ...ready }), 4);
  assert.equal(initialStepIndex({ ...row, segmentId: null }, { ...ready }), 0);
  assert.equal(initialStepIndex({ ...row, subject: "" }, { ...ready }), 2);
  assert.equal(initialStepIndex({ ...row, body: "" }, { ...ready }), 3);
  // SMS drafts skip the subject step entirely (3 gates, review = 3).
  assert.equal(initialStepIndex({ ...row, channel: "sms", subject: "" }, { ...ready }), 3);
  // A stale enabled A/B without subject B must not strand an SMS draft.
  assert.equal(
    initialStepIndex(
      { ...row, channel: "sms", abTest: { enabled: true, subjectB: "" } },
      { ...ready },
    ),
    3,
  );
});

/**
 * Loading a template REPLACES subject and body, saves it, and cannot be undone —
 * and the picker lives on the Channel step, two steps before Content, so it is
 * easy to hit after the email is already designed. It used to do that silently.
 * These pin when the wizard must stop and ask.
 */
test("templateWouldOverwrite: only when there is real work to lose", () => {
  const tpl = { body: "<p>template</p>", subject: "Template subject" };

  // Nothing written yet — loading destroys nothing, so no confirmation.
  assert.equal(templateWouldOverwrite({ body: "", subject: "" }, tpl), false);
  assert.equal(templateWouldOverwrite({ body: "   \n\t ", subject: "" }, tpl), false, "whitespace is not work");

  // A designed email is about to be thrown away. This is the case that shipped
  // broken: silent, saved to the server, unrecoverable.
  assert.equal(templateWouldOverwrite({ body: "<p>my designed email</p>", subject: "" }, tpl), true);

  // Re-picking the template you are already using changes nothing, so asking
  // would be noise — and noise is what teaches people to click through the
  // prompt that does matter.
  assert.equal(templateWouldOverwrite({ body: tpl.body, subject: tpl.subject }, tpl), false);
  assert.equal(
    templateWouldOverwrite({ body: `  ${tpl.body}\n`, subject: tpl.subject }, tpl),
    false,
    "compared trimmed, not byte-for-byte",
  );

  // An SMS body counts the same as designed HTML.
  assert.equal(
    templateWouldOverwrite({ body: "Hi {first_name}, we're open late" }, { body: "Different text" }),
    true,
  );
});

test("templateWouldOverwrite also protects a subject with an empty body", () => {
  // Found reviewing the v0.5.228 fix: it looked at the BODY only. Loading a
  // template sets the subject whenever the template has one, so a subject
  // someone had written — quite possibly the one the AI assistant had just
  // generated for them — was replaced and saved with no prompt at all, because
  // the body was still empty and the guard saw nothing at stake.
  const tpl = { body: "<p>t</p>", subject: "Template subject" };
  assert.equal(templateWouldOverwrite({ body: "", subject: "My careful subject" }, tpl), true);

  // But an empty subject has nothing to lose, and a template with no subject of
  // its own overwrites nothing.
  assert.equal(templateWouldOverwrite({ body: "", subject: "" }, tpl), false);
  assert.equal(
    templateWouldOverwrite({ body: "", subject: "Mine" }, { body: "<p>t</p>", subject: null }),
    false,
    "a template with no subject leaves yours alone",
  );
});

/**
 * The Send control moved into the wizard header, where it is visible from step
 * one. These pin the grammar it uses to say why it is locked — the counting
 * mistake worth guarding is including the Review step, which would report two
 * steps left for one unwritten email.
 */
const gates = [
  { label: "Audience", done: true },
  { label: "Channel", done: true },
  { label: "Subject", done: true },
  { label: "Content", done: false },
];

test("the Send control counts and names the step that is holding it", () => {
  assert.equal(stepsLeft(gates), 1);
  assert.equal(sendControlLabel(gates, "now"), "Send — 1 step left");
  assert.equal(sendBlockedReason(gates), "Content step incomplete");
  assert.deepEqual(firstBlockedStep(gates), { label: "Content", done: false });
});

test("two open gates are plural, and the FIRST one is the one named", () => {
  const two = [{ label: "Audience", done: false }, ...gates.slice(1)];
  assert.equal(sendControlLabel(two, "now"), "Send — 2 steps left");
  assert.equal(sendBlockedReason(two), "Audience step incomplete");
});

test("all green reads as Send, or Schedule when a time was picked", () => {
  const green = gates.map((s) => ({ ...s, done: true }));
  assert.equal(sendControlLabel(green, "now"), "Send");
  assert.equal(sendControlLabel(green, "later"), "Schedule");
  assert.equal(sendBlockedReason(green), null);
});
