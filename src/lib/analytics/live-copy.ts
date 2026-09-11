/**
 * The Live board's narration — every sentence the /live screen reads aloud.
 *
 * ADR 0016: a narrated number is one the data produced and the page reads
 * aloud, never one a model writes at request time. The Live board's headline
 * ("7 on the store right now — 3 identified, 4 anonymous.") and its anonymous
 * rollup ("2 on the blog, 1 at checkout") are counts, so they belong here,
 * beside the page, as arithmetic that can be tested without a database, a
 * Redis, or a browser.
 *
 * Pure module: no imports, no I/O, and no clock — every function that talks
 * about time takes an already-measured duration in milliseconds, so a test can
 * state "six minutes" without freezing Date.now().
 *
 * The cadence numbers (poll / heartbeat / TTL) are NOT duplicated here: they
 * live in the modules that actually implement them and are passed in, because a
 * sentence that says "refreshes every 10 seconds" is a lie the moment the real
 * interval changes.
 */

/* --------------------------------------------------------------- durations --- */

/** Compact age for a rail or a hover title: "4s", "3m", "2h". */
export function sinceLabel(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.round(m / 60)}h`;
}

/** The same age as a phrase: "4s ago". */
export function agoLabel(ms: number): string {
  return `${sinceLabel(ms)} ago`;
}

/**
 * How long this visitor has been on the store, from the first heartbeat of
 * their current visit. Under a minute the honest answer is not "0 min" — they
 * have only just arrived, and saying so is the fact.
 */
export function onSiteClause(ms: number | null | undefined): string | null {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return null;
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "just arrived";
  if (mins < 60) return `${mins} min on site`;
  const hours = Math.floor(mins / 60);
  return `${hours} hr${hours === 1 ? "" : "s"} on site`;
}

/* ---------------------------------------------------------------- ordinals --- */

/** "1st", "2nd", "3rd", "4th" — 11th/12th/13th included. */
export function ordinal(n: number): string {
  const abs = Math.abs(Math.trunc(n));
  const tens = abs % 100;
  if (tens >= 11 && tens <= 13) return `${abs}th`;
  const suffix = { 1: "st", 2: "nd", 3: "rd" }[abs % 10] ?? "th";
  return `${abs}${suffix}`;
}

/**
 * "3rd visit this week" — sessions are gap-delimited, so this counts VISITS,
 * not page views. One session is their first, which is worth saying plainly
 * rather than as "1st visit".
 */
export function visitClause(visits: number | null | undefined): string | null {
  if (visits == null || !Number.isFinite(visits) || visits < 1) return null;
  const n = Math.trunc(visits);
  if (n === 1) return "first visit this week";
  return `${ordinal(n)} visit this week`;
}

/** "2 add-to-cart clicks" — the embed reports clicks, never cart contents, so
 *  the clause says clicks. A running "2 items" would drift upward forever:
 *  there is no remove-from-cart event to subtract. */
export function cartClicksClause(clicks: number | null | undefined): string | null {
  if (!clicks || clicks < 1) return null;
  return `${clicks} add-to-cart click${clicks === 1 ? "" : "s"}`;
}

/** "last viewed Hydra Peel Refill" — the product NAME the snippet reported.
 *  Nothing joins a product to a category here, so the clause never claims one. */
export function lastViewedClause(product: string | null | undefined): string | null {
  const name = (product ?? "").trim();
  return name ? `last viewed ${name}` : null;
}

/* ---------------------------------------------------------------- headline --- */

export interface LiveHeadline {
  total: number;
  /** Anyone on the store at all — drives the dot's tone as well as the wording. */
  present: boolean;
  /** The 23px sentence: the count and how it splits. */
  lead: string;
}

/**
 * "7 on the store right now — 3 identified, 4 anonymous."
 *
 * A zero side is never printed as "0": the sentence says which of the two
 * things is absent, because "3 identified, 0 anonymous" reads as a measurement
 * failure rather than as "we know who all three of them are".
 */
export function liveHeadline(i: { identified: number; anonymous: number }): LiveHeadline {
  const identified = Math.max(0, Math.trunc(i.identified));
  const anonymous = Math.max(0, Math.trunc(i.anonymous));
  const total = identified + anonymous;
  if (total === 0) {
    return { total: 0, present: false, lead: "Nobody is on the store right now." };
  }
  const people = total === 1 ? "1 person" : `${total} people`;
  const split =
    identified > 0 && anonymous > 0
      ? `${identified} identified, ${anonymous} anonymous`
      : identified > 0
        ? total === 1
          ? "identified"
          : "all identified"
        : total === 1
          ? "not identified yet"
          : "none identified yet";
  return { total, present: true, lead: `${people} on the store right now — ${split}.` };
}

/**
 * The because-clause under the headline: the real cadence, in the real numbers.
 * Callers pass the intervals from the modules that own them, so this sentence
 * cannot drift away from the code that implements it.
 */
export function liveCadence(i: { pollSeconds: number; heartbeatSeconds: number; ttlSeconds: number }): string {
  return (
    `This board re-reads presence every ${i.pollSeconds} seconds. ` +
    `The on-site snippet beats every ${i.heartbeatSeconds} seconds, and a visitor drops off ` +
    `${i.ttlSeconds} seconds after their last beat — so someone who has just closed the tab can linger briefly.`
  );
}

/* ----------------------------------------------------------------- buckets --- */

/**
 * Where an anonymous visitor is, in words. The phrase carries its own
 * preposition so the rollup reads as English ("1 at checkout", not "1 on
 * checkout"); the bucket is deliberately coarse, because the point of the
 * rollup is the SHAPE of the anonymous traffic, not a list of URLs.
 */
export function pathBucket(path: string | null | undefined): string {
  const p = (path ?? "").trim().toLowerCase();
  if (!p) return "on an unknown page";
  const clean = p.split("?")[0].split("#")[0];
  if (clean === "/" || clean === "") return "on the homepage";
  if (/^\/(blog|news)(\/|$)/.test(clean)) return "on the blog";
  if (/^\/pricing(\/|$)/.test(clean)) return "on pricing";
  if (/^\/checkout(\/|$)/.test(clean)) return "at checkout";
  if (/^\/(cart|basket)(\/|$)/.test(clean)) return "in the cart";
  if (/^\/(products?|p|shop)(\/|$)/.test(clean)) return "on a product page";
  return "on other pages";
}

export interface PathBucket {
  label: string;
  count: number;
}

/**
 * Count anonymous visitors by bucket. Sorted by size, then alphabetically, so
 * the same set of visitors always produces the same sentence.
 */
export function bucketPaths(paths: (string | null | undefined)[]): PathBucket[] {
  const counts = new Map<string, number>();
  for (const p of paths) {
    const label = pathBucket(p);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** "identities appear when they share an email" — true of the embed's identify
 *  path (an email typed into any form sets `roveki_email` in localStorage). */
export const IDENTITY_NOTE = "identities appear when they share an email";

/**
 * "2 on the blog, 1 on pricing and 1 at checkout — identities appear when they
 * share an email."
 *
 * Every anonymous visitor is inside one of these counts. The rollup replaces a
 * row per anonymous visitor, so it must never truncate: an "and 3 others" would
 * hide people the board claims to be showing.
 */
export function anonymousSentence(buckets: PathBucket[]): string {
  if (buckets.length === 0) return "";
  const parts = buckets.map((b) => `${b.count} ${b.label}`);
  const list =
    parts.length === 1
      ? parts[0]
      : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${list} — ${IDENTITY_NOTE}.`;
}

/** "4 anonymous visitors" — the rollup row's name. */
export function anonymousTitle(count: number): string {
  return `${count} anonymous visitor${count === 1 ? "" : "s"}`;
}

/* ------------------------------------------------------------------- notes --- */

/** The board with nobody on it. Two different problems, two different answers:
 *  an empty store is normal, a snippet that never reported is a setup step. */
export function emptyBoard(snippetActive: boolean): string {
  return snippetActive
    ? "Nobody's on the store right now. This board fills in as visitors browse — the tracking snippet is reporting."
    : "Nobody's on the store right now, and the tracking snippet has never reported. Until it's installed on your storefront this board stays empty.";
}

/** Presence without Redis is a per-instance map: on serverless each lambda sees
 *  only the heartbeats that happened to land on it, so the count is a floor. */
export function presenceStoreNote(shared: boolean): string | null {
  return shared
    ? null
    : "Presence is held in this server's memory rather than Redis, so on a multi-instance deploy the list is partial — treat the count as a minimum. Configure Redis in Settings → Connections for a complete picture.";
}

/** The poll failed. The rows on screen are the last good snapshot, not live. */
export const FETCH_ERROR_NOTE =
  "Couldn't reach presence just now — the list below is the last good snapshot, not the current one.";

/** Why the rows are in the order they are. ADR 0011: the ordering rule is part
 *  of what the widget means. */
export const ORDER_CAPTION =
  "Identified visitors first, the strongest reason to act at the top, then most recently active. Anonymous visitors are summarised in the last row so none of them is hidden.";
