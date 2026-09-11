/**
 * Send-plan copy — the sentences the campaign wizard's "Send plan" panel reads
 * out beside its figures.
 *
 * ADR 0016: a narrated number is one the SQL computed and the page only reads
 * aloud. This panel narrates four of them (segment size, reachable, suppressed,
 * attribution window), so the grammar lives here — arithmetic and wording, no
 * I/O — rather than being concatenated inside JSX where it could not be tested
 * and would drift from the numbers printed next to it. Modelled on
 * lib/analytics/briefing-copy.ts.
 *
 * ADR 0011: every row in that panel is a bare count. Each sentence below exists
 * to say what one of them means and what happens to it at send.
 *
 * Two honesty constraints are baked into the wording and must survive edits:
 *  - the suppressed count reads the Omnisend MIRROR, never Omnisend itself (a
 *    bulk estimate that called canContact() would fire one live GET per stale
 *    contact), so the sentence says "as of the last sync";
 *  - it is an estimate. The per-recipient gate at send time is authoritative
 *    and the number can move before then, which the copy says rather than
 *    implying a promise.
 *
 * Pure module: no imports, no I/O.
 */

export interface SendPlanFigures {
  /** Channel display label, e.g. "Email" — already resolved by the caller. */
  channelLabel: string;
  /** False before an audience is chosen: every figure is unknown, not zero. */
  audiencePicked: boolean;
  /** Resend drafts target the source campaign's non-openers, not a segment. */
  resend: boolean;
  /** Segment size (resend: how many the source campaign was sent to). */
  total: number | null;
  /** How many of those have an address on this channel. Null = still counting. */
  reachable: number | null;
  /** Of the reachable, how many the consent mirror would skip today. Null =
   *  not computed for this audience kind. */
  suppressed: number | null;
  attributionWindowDays: number;
}

/** Thousands separators without Intl: a locale-dependent formatter would make
 *  this module's tests depend on the machine that runs them. */
function n(v: number): string {
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

const plural = (v: number, word: string) => `${n(v)} ${word}${v === 1 ? "" : "s"}`;

/**
 * The Recipients row's value. "Estimating…" rather than a stale count while a
 * request is in flight — a number that belongs to the previous segment is worse
 * than no number, because it looks like an answer.
 */
export function recipientsValue(f: SendPlanFigures): string {
  if (!f.audiencePicked) return "—";
  if (f.reachable == null) return "Estimating…";
  // "0 suppressed" is not worth a clause; the caption already says nobody is
  // blocked. The clause only appears when it changes what will happen.
  if (f.suppressed != null && f.suppressed > 0) return `${n(f.reachable)} · ${n(f.suppressed)} suppressed`;
  return n(f.reachable);
}

/** The Attribution window row's value. */
export function attributionValue(days: number): string {
  return plural(days, "day");
}

/**
 * The paragraph under the panel: what the three rows mean together. Composed in
 * one place so the sentence and the figures above it can never disagree.
 */
export function sendPlanCaption(f: SendPlanFigures): string {
  const attribution = `Orders within ${plural(f.attributionWindowDays, "day")} of a click count toward this campaign.`;
  if (!f.audiencePicked) return `Pick an audience to see who this reaches. ${attribution}`;
  if (f.reachable == null || f.total == null) {
    return `Counting who can be reached on ${f.channelLabel}. ${attribution}`;
  }

  const reach = f.resend
    ? `${n(f.reachable)} of the ${n(f.total)} people the original campaign was sent to never opened it and can be reached on ${f.channelLabel}.`
    : `${n(f.reachable)} of ${n(f.total)} in this segment can be reached on ${f.channelLabel}.`;

  const suppression =
    f.suppressed == null
      ? "Opt-outs are re-checked for every recipient at send time and skipped."
      : f.suppressed === 0
        ? "None of them are opted out or unsubscribed as of the last Omnisend sync; consent is checked again for each one at send."
        : `${n(f.suppressed)} of those are opted out or unsubscribed as of the last Omnisend sync and are skipped at send.`;

  return `${reach} ${suppression} ${attribution}`;
}

export interface FooterNote {
  text: string;
  /** True = this is a real problem with the send, not a reassurance. */
  warn: boolean;
}

/**
 * What the preview's footer line says about unsubscribe + tracking.
 *
 * The mockup put a red "unsubscribe missing" here. It is not a state this app
 * can reach: decorateEmailHtml() appends an unsubscribe footer to every campaign
 * body that lacks one and unsubHeaders() adds the RFC-8058 one-click headers, so
 * a campaign cannot send without a way out. The one case where that whole layer
 * is skipped is a missing public URL — which is a genuine blocker, and is what
 * occupies the slot instead.
 */
export function unsubscribeNote(hasPublicUrl: boolean): FooterNote {
  return hasPublicUrl
    ? { warn: false, text: "Unsubscribe footer and open/click tracking are added automatically at send." }
    : {
        warn: true,
        text: "No public URL configured — this send will go out with no unsubscribe link and no tracking. Set one in Settings → Branding.",
      };
}

/**
 * The caveat under the preview's From line. The preview shows the BRAND name;
 * the envelope From is the connector's sending address (Resend's from, or the
 * SMTP/Google mailbox), which this screen has no business editing but should
 * not silently misrepresent either.
 */
export function fromNameNote(fromName: string): string {
  return `Shown as “${fromName}” — the sending address itself comes from your email connector.`;
}
