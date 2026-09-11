import test from "node:test";
import assert from "node:assert/strict";
import {
  landingAnswer,
  landingLeadsEmpty,
  landingLeadsFooter,
  landingStatNotes,
  type LandingAnswerInput,
} from "./landing-copy";

const base: LandingAnswerInput = {
  status: "published",
  slug: "peel-training",
  views: 1_204,
  leads: 86,
  rate: 86 / 1_204,
  consent: 79,
  newContacts: 31,
  unlinked: 0,
  medianRate: 0.042,
  benchmarkPages: 6,
  formEnabled: true,
  publishedLabel: "14 Jul",
};

test("a live page leads with its conversion and the median it is measured against", () => {
  const a = landingAnswer(base);
  assert.equal(a.eyebrow, "This page · live since 14 Jul");
  assert.equal(a.leadBefore, "86 leads from 1,204 views — a 7.1% conversion, ");
  assert.equal(a.compareWord, "above");
  assert.equal(a.compareDirection, "up");
  assert.equal(a.leadAfter, " the 4.2% median across your 6 published pages.");
  assert.equal(
    a.support,
    "31 of the 86 were new to the CRM; the other 55 already existed as contacts. 79 gave marketing consent, so 7 cannot be emailed.",
  );
});

test("a below-median page says so, and the direction drives the colour", () => {
  const a = landingAnswer({ ...base, leads: 20, rate: 20 / 1_204, medianRate: 0.05 });
  assert.equal(a.compareWord, "below");
  assert.equal(a.compareDirection, "down");
  assert.match(a.leadAfter, /5\.0% median across your 6 published pages\.$/);
});

test("the comparison word is decided at the precision the numbers are printed at", () => {
  // 7.14% vs a 7.144% median: both print "7.1%", so neither is "above" the other.
  const a = landingAnswer({ ...base, medianRate: 0.07144 });
  assert.equal(a.compareWord, "level with");
  assert.equal(a.compareDirection, "flat");
  assert.match(a.leadAfter, /^ the 7\.1% median/);
});

test("the only published page has nothing to compare against — no invented benchmark", () => {
  const a = landingAnswer({ ...base, benchmarkPages: 1, medianRate: 0.071 });
  assert.equal(a.compareWord, null);
  assert.equal(a.compareDirection, null);
  assert.equal(a.leadBefore, "86 leads from 1,204 views — a 7.1% conversion; no other published page to compare it against.");
  assert.equal(a.leadAfter, "");
  assert.equal(landingStatNotes({ ...base, benchmarkPages: 1 }).conversionNote, "no other page to compare");
});

test("no views means no conversion rate — never a 0.0%", () => {
  const empty = { ...base, views: 0, leads: 0, rate: null, consent: 0, newContacts: 0 };
  const a = landingAnswer(empty);
  assert.equal(a.leadBefore, "No views recorded yet, so there is no conversion rate to report.");
  assert.equal(a.compareWord, null);
  const notes = landingStatNotes(empty);
  assert.equal(notes.conversionValue, null);
  assert.equal(notes.conversionNote, "needs views");
  assert.equal(notes.conversionTone, null);
});

test("leads without views is a real state (the view counter is fire-and-forget), not an impossible one", () => {
  const a = landingAnswer({ ...base, views: 0, leads: 3, rate: null, consent: 3, newContacts: 3 });
  assert.equal(a.leadBefore, "3 leads and no views recorded, so there is no conversion rate to report.");
});

test("views but no leads names the missing event rather than reporting a zero", () => {
  const a = landingAnswer({ ...base, leads: 0, rate: 0, consent: 0, newContacts: 0 });
  assert.equal(a.leadBefore, "1,204 views and no leads yet — the form has not been submitted once.");
  assert.equal(
    a.support,
    "Consent is recorded per submission, so the first lead arrives with its opt-in wording attached.",
  );
});

test("a switched-off form is the explanation for an empty page, wherever it is said", () => {
  const a = landingAnswer({ ...base, leads: 0, rate: 0, consent: 0, newContacts: 0, formEnabled: false });
  assert.equal(a.support, "The lead form is switched off in Settings, so this page cannot capture anything.");
  assert.equal(
    landingLeadsEmpty({ ...base, formEnabled: false }).body,
    "The lead form is switched off in Settings, so this page cannot capture anything.",
  );
  // With leads already captured, the same fact is phrased as what it now stops.
  const b = landingAnswer({ ...base, formEnabled: false });
  assert.match(b.support ?? "", /so no further leads can arrive\.$/);
});

test("a draft says it is a draft, and never claims a publish date", () => {
  const a = landingAnswer({ ...base, status: "draft", publishedLabel: null, leads: 0, rate: null, consent: 0, newContacts: 0, views: 0 });
  assert.equal(a.eyebrow, "Draft · not published yet");
  assert.equal(a.support, "Nothing is captured until the page is published.");
  assert.equal(
    landingLeadsEmpty({ ...base, status: "draft", views: 0 }).body,
    "Publish the page and leads will appear here the moment someone submits the form.",
  );
});

test("an archived page is named as archived rather than shown as live", () => {
  assert.equal(landingAnswer({ ...base, status: "archived" }).eyebrow, "Archived · no longer live");
});

test("every lead already existing is a verdict, not a zero", () => {
  const a = landingAnswer({ ...base, newContacts: 0 });
  assert.match(a.support ?? "", /^None of the 86 were new — every one already existed as a contact\./);
  assert.equal(landingStatNotes({ ...base, newContacts: 0 }).leadsNote, "none new to the CRM");
});

test("every lead being new reads as English, not arithmetic", () => {
  const a = landingAnswer({ ...base, newContacts: 86 });
  assert.match(a.support ?? "", /^All 86 were new to the CRM/);
  assert.doesNotMatch(a.support ?? "", /the other 0/);
});

test("full consent and no consent are both stated without a subtraction", () => {
  assert.match(landingAnswer({ ...base, consent: 86 }).support ?? "", /All of them gave marketing consent\./);
  assert.match(landingAnswer({ ...base, consent: 0 }).support ?? "", /None gave marketing consent, so none of them can be emailed\./);
});

test("an unlinked lead is surfaced — it is the one failure the screen used to hide", () => {
  const a = landingAnswer({ ...base, unlinked: 2 });
  assert.match(a.support ?? "", /2 could not be matched to a contact record, so no tag or automation ran for them\./);
  const one = landingAnswer({ ...base, unlinked: 1 });
  assert.match(one.support ?? "", /ran for it\./);
});

test("singulars are grammatical throughout", () => {
  const a = landingAnswer({ ...base, views: 1, leads: 1, rate: 1, consent: 1, newContacts: 1, benchmarkPages: 1 });
  assert.equal(a.leadBefore, "1 lead from 1 view — a 100.0% conversion; no other published page to compare it against.");
  assert.match(a.support ?? "", /^It was new to the CRM/);
  assert.match(a.support ?? "", /It gave marketing consent\.$/);
  assert.equal(landingLeadsEmpty({ ...base, views: 1 }).body, "1 person has viewed /p/peel-training; nobody has submitted the form yet.");
  assert.equal(landingLeadsFooter(1, 1), "1 lead · consent recorded per submission for GDPR");
});

test("the stat captions carry the basis of each figure", () => {
  const notes = landingStatNotes(base);
  assert.equal(notes.viewsNote, "all views of /p/peel-training");
  assert.equal(notes.leadsNote, "31 new to the CRM");
  assert.equal(notes.conversionValue, "7.1%");
  assert.equal(notes.conversionNote, "vs 4.2% median across your pages");
  assert.equal(notes.conversionTone, "up");
  assert.equal(notes.consentNote, "of 86 · marketable");
});

test("a below-median conversion is not tinted as a win", () => {
  assert.equal(landingStatNotes({ ...base, medianRate: 0.09 }).conversionTone, null);
});

test("an empty page's captions say nothing is there rather than printing zeros", () => {
  const notes = landingStatNotes({ ...base, leads: 0, rate: 0, consent: 0, newContacts: 0 });
  assert.equal(notes.leadsNote, "no submissions yet");
  assert.equal(notes.consentNote, "no leads yet");
});

test("the footer is hidden at zero leads and admits the 200-row cap above it", () => {
  assert.equal(landingLeadsFooter(0, 0), null);
  assert.equal(landingLeadsFooter(86, 86), "86 leads · consent recorded per submission for GDPR");
  assert.equal(
    landingLeadsFooter(413, 200),
    "Showing the latest 200 of 413 leads · consent recorded per submission for GDPR",
  );
});

test("a page nobody has seen tells you what to do with it", () => {
  assert.equal(
    landingLeadsEmpty({ ...base, views: 0 }).body,
    "Nobody has viewed /p/peel-training yet — share the link and the first lead will land here.",
  );
});
