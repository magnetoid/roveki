import { appLocale } from "@/lib/format";
/**
 * The landing-page answer — the sentence and captions at the top of
 * /landing-pages/[id].
 *
 * Deterministic by design, like `briefing-copy.ts` and `contacts-copy.ts`:
 * ADR 0016 says a narrated number is one the SQL computed and the page only
 * reads aloud. The mockup this screen was drawn from captioned the conversion
 * cell "strong for cold traffic" — a judgment with no benchmark behind it, and
 * exactly the kind of sentence this module exists to replace. What it says
 * instead is a comparison against the median of the store's own published
 * pages, which is checkable.
 *
 * The rule the wording encodes: a clause with nothing behind it is OMITTED, not
 * zeroed. No views means there is no conversion rate — not "0.0%". No other
 * published page means there is no comparison — not "0% above median".
 *
 * "New to the CRM" is a DERIVATION, not stored truth: a lead counts as new when
 * the CRM held no earlier trace of that email when it arrived (no earlier Woo
 * order, no earlier submission). `src/lib/landing/stats.ts` states the two ways
 * that can misclassify. The wording here says "new to the CRM" rather than
 * "created a contact" precisely because it is a claim about what the CRM knew,
 * not about which row was inserted.
 *
 * Pure module: no imports, no I/O, no Intl. Dates arrive pre-formatted, because
 * formatting one needs a pinned locale and timezone that belong to the caller.
 */

export type LandingStatusName = "draft" | "published" | "archived";

export interface LandingAnswerInput {
  status: LandingStatusName;
  /** The public slug, for "/p/{slug}" in the captions. */
  slug: string;
  /** Lifetime views of the public page. */
  views: number;
  /** Rows in landing_submissions for this page. */
  leads: number;
  /** Conversion as a fraction, or null when there are no views to divide by.
   *  Passed in rather than derived here: `conversionRate()` in
   *  `src/lib/landing/store.ts` owns that rule, and two definitions of the same
   *  ratio is exactly how a caption drifts from the figure above it. */
  rate: number | null;
  /** Of those, the ones that gave marketing consent. */
  consent: number;
  /** Of those, the ones with no earlier trace in the CRM. */
  newContacts: number;
  /** Of those, the ones whose contact upsert never resolved a key. */
  unlinked: number;
  /** Median conversion (0–1) across published pages with views; null if none. */
  medianRate: number | null;
  /** How many pages that median is drawn from. Below 2, no comparison exists. */
  benchmarkPages: number;
  /** Whether the lead form is switched on in Settings. */
  formEnabled: boolean;
  /** Pre-formatted publish date ("12 Jul"), or null when never published. */
  publishedLabel: string | null;
}

export interface LandingAnswer {
  eyebrow: string;
  /** The lead sentence up to the comparison word. */
  leadBefore: string;
  /** "above" / "below" / "level with" — the ONLY word the page colours. */
  compareWord: string | null;
  /** Which way to colour it. Null when there is no comparison. */
  compareDirection: "up" | "down" | "flat" | null;
  /** The rest of the lead sentence after the comparison word. */
  leadAfter: string;
  /** The because-clause, or null when there is nothing honest to add. */
  support: string | null;
}

export interface LandingStatNotes {
  viewsNote: string;
  leadsNote: string;
  /** "7.1%", or null when there are no views to divide by. */
  conversionValue: string | null;
  conversionNote: string;
  /** Tint the figure only when it is strictly above the median. */
  conversionTone: "up" | null;
  consentNote: string;
}

export interface LandingLeadsEmpty {
  title: string;
  body: string;
}

const n = (v: number) => Math.round(v).toLocaleString(appLocale());

/** Percentages are printed to one decimal, and COMPARED at that precision —
 *  so "above the 7.1% median" can never sit next to a 7.1% figure. */
const pct1 = (rate: number) => Math.round(rate * 1000) / 10;
const pctText = (rate: number) => pct1(rate).toFixed(1);

const plural = (v: number, one: string, many: string) => (v === 1 ? one : many);

function eyebrowFor(i: LandingAnswerInput): string {
  if (i.status === "archived") return "Archived · no longer live";
  if (i.status !== "published") return "Draft · not published yet";
  return i.publishedLabel ? `This page · live since ${i.publishedLabel}` : "This page · live";
}

/** "31 of the 86 were new to the CRM; the other 55 already existed as contacts." */
function originClause(leads: number, newContacts: number): string {
  if (newContacts <= 0) return `None of the ${n(leads)} were new — every one already existed as a contact.`;
  if (newContacts >= leads) {
    return leads === 1
      ? "It was new to the CRM — nothing here knew that address before."
      : `All ${n(leads)} were new to the CRM — nothing here knew those addresses before.`;
  }
  return `${n(newContacts)} of the ${n(leads)} were new to the CRM; the other ${n(leads - newContacts)} already existed as contacts.`;
}

/** "79 gave marketing consent, so 7 cannot be emailed." */
function consentClause(leads: number, consent: number): string {
  if (consent <= 0) return `None gave marketing consent, so none of them can be emailed.`;
  if (consent >= leads) return leads === 1 ? "It gave marketing consent." : "All of them gave marketing consent.";
  return `${n(consent)} gave marketing consent, so ${n(leads - consent)} cannot be emailed.`;
}

export function landingAnswer(i: LandingAnswerInput): LandingAnswer {
  const eyebrow = eyebrowFor(i);
  const rate = i.rate;

  let leadBefore: string;
  let compareWord: string | null = null;
  let compareDirection: LandingAnswer["compareDirection"] = null;
  let leadAfter = "";

  if (rate == null) {
    // The view counter is fire-and-forget from the public page, so leads
    // without views is a real state rather than an impossible one.
    leadBefore =
      i.leads > 0
        ? `${n(i.leads)} ${plural(i.leads, "lead", "leads")} and no views recorded, so there is no conversion rate to report.`
        : "No views recorded yet, so there is no conversion rate to report.";
  } else if (i.leads <= 0) {
    leadBefore = `${n(i.views)} ${plural(i.views, "view", "views")} and no leads yet — the form has not been submitted once.`;
  } else {
    const head = `${n(i.leads)} ${plural(i.leads, "lead", "leads")} from ${n(i.views)} ${plural(i.views, "view", "views")} — a ${pctText(rate)}% conversion`;
    if (i.medianRate == null || i.benchmarkPages < 2) {
      leadBefore = `${head}; no other published page to compare it against.`;
    } else {
      const mine = pct1(rate);
      const median = pct1(i.medianRate);
      compareWord = mine > median ? "above" : mine < median ? "below" : "level with";
      compareDirection = mine > median ? "up" : mine < median ? "down" : "flat";
      leadBefore = `${head}, `;
      leadAfter = ` the ${pctText(i.medianRate)}% median across your ${n(i.benchmarkPages)} published pages.`;
    }
  }

  const parts: string[] = [];
  if (i.leads > 0) {
    parts.push(originClause(i.leads, i.newContacts));
    parts.push(consentClause(i.leads, i.consent));
    if (i.unlinked > 0) {
      parts.push(
        `${n(i.unlinked)} could not be matched to a contact record, so no tag or automation ran for ${plural(i.unlinked, "it", "them")}.`,
      );
    }
    if (!i.formEnabled) parts.push("The lead form is switched off in Settings, so no further leads can arrive.");
  } else if (!i.formEnabled) {
    parts.push("The lead form is switched off in Settings, so this page cannot capture anything.");
  } else if (i.status !== "published") {
    parts.push("Nothing is captured until the page is published.");
  } else {
    parts.push("Consent is recorded per submission, so the first lead arrives with its opt-in wording attached.");
  }

  return {
    eyebrow,
    leadBefore,
    compareWord,
    compareDirection,
    leadAfter,
    support: parts.length > 0 ? parts.join(" ") : null,
  };
}

/**
 * The four captions under the stat strip. Every cell carries one (ADR 0011):
 * these are lifetime counters with no prior period, so the caption is the only
 * thing that makes the figure mean anything.
 */
export function landingStatNotes(i: LandingAnswerInput): LandingStatNotes {
  const rate = i.rate;
  const comparable = rate != null && i.medianRate != null && i.benchmarkPages >= 2;

  return {
    viewsNote: `all views of /p/${i.slug}`,
    leadsNote:
      i.leads <= 0
        ? "no submissions yet"
        : i.newContacts <= 0
          ? "none new to the CRM"
          : `${n(i.newContacts)} new to the CRM`,
    conversionValue: rate == null ? null : `${pctText(rate)}%`,
    conversionNote:
      rate == null
        ? "needs views"
        : comparable
          ? `vs ${pctText(i.medianRate as number)}% median across your pages`
          : "no other page to compare",
    conversionTone: comparable && pct1(rate as number) > pct1(i.medianRate as number) ? "up" : null,
    consentNote: i.leads <= 0 ? "no leads yet" : `of ${n(i.leads)} · marketable`,
  };
}

/** The empty table. "No leads captured yet." does not say what to do about it. */
export function landingLeadsEmpty(
  i: Pick<LandingAnswerInput, "status" | "slug" | "views" | "formEnabled">,
): LandingLeadsEmpty {
  const title = "No leads yet";
  if (!i.formEnabled) {
    return { title, body: "The lead form is switched off in Settings, so this page cannot capture anything." };
  }
  if (i.status !== "published") {
    return { title, body: "Publish the page and leads will appear here the moment someone submits the form." };
  }
  if (i.views > 0) {
    return {
      title,
      body: `${n(i.views)} ${plural(i.views, "person has", "people have")} viewed /p/${i.slug}; nobody has submitted the form yet.`,
    };
  }
  return { title, body: `Nobody has viewed /p/${i.slug} yet — share the link and the first lead will land here.` };
}

/**
 * The footer under the table. It is also the ADR 0011 explanation of the
 * Consent column: `landing_submissions` carries consent_given, the exact
 * consent_text agreed to, the timestamp, the IP and the source URL, and the
 * rows deliberately survive the page being deleted.
 */
export function landingLeadsFooter(leads: number, shown: number): string | null {
  if (leads <= 0) return null;
  const head =
    shown < leads
      ? `Showing the latest ${n(shown)} of ${n(leads)} leads`
      : `${n(leads)} ${plural(leads, "lead", "leads")}`;
  return `${head} · consent recorded per submission for GDPR`;
}
