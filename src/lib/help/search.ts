/**
 * Searching the guides.
 *
 * Deliberately boring: normalise, split into terms, score each field, require
 * every term to hit something. No fuzzy matching and no stemming — a wrong guide
 * confidently ranked first is worse than no result, and this has to be
 * explainable when someone asks why their search found what it found.
 *
 * Runs on the server (the ⌘K route calls it alongside its other lookups), so the
 * corpus never reaches a browser.
 */
import { allArticles, type HelpHit } from "./registry";
import { articleToPlainText } from "./plain-text";

export interface HelpSearchHit {
  href: string;
  title: string;
  summary: string;
  section: string;
  score: number;
}

/**
 * Lowercase, strip accents, drop apostrophes, collapse punctuation to spaces.
 *
 * The apostrophe has to go BEFORE the punctuation collapse, and that ordering is
 * load-bearing. Collapsing first turns "can't" into "can t" — a stray one-letter
 * token that matches almost any body text, while the real word never forms. That
 * silently broke three things at once: the keyword someone wrote as "can't see"
 * could not be matched by anyone typing it, the "cant"/"dont" entries in the
 * stopword list below were unreachable, and the two spellings of the same word
 * scored differently. Removing the apostrophe makes both sides agree on "cant".
 */
function normalise(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Does `term` start a word in `haystack`?
 *
 * Not `includes()`. Plain substring matching means a short term matches the
 * middle of an unrelated word, and short terms are exactly what people type:
 * searching "vat" ranked "Notes and what stays **private**" above the VAT
 * article, because "pri-VAT-e" contains it in both the title and a keyword, and
 * a title hit outweighs a keyword hit.
 *
 * Anchoring to a word start keeps the useful half of substring matching — typing
 * "order" still finds "orders", "camp" still finds "campaign" — while dropping
 * the half that produces nonsense. Both sides are already space-collapsed by
 * normalise(), so this is exact rather than a heuristic.
 */
function startsWord(haystack: string, term: string): boolean {
  return haystack.startsWith(term) || haystack.includes(` ${term}`);
}

const FIELD_WEIGHT = { title: 6, keyword: 4, summary: 2, section: 1, body: 1 } as const;

/**
 * Bonus when a query covers every word of a multi-word keyword.
 *
 * Multi-word keywords ("can't see", "two factor") are phrases an author wrote
 * down specifically to catch a way of asking. Scoring their words independently
 * throws that intent away: "why can't I see orders" gave one point for "see" and
 * lost to an unrelated article whose *title* happens to end "…they can see".
 *
 * Adjacency is deliberately not required — "can't see" should still fire for
 * "why can't I see orders", where the query puts a word in between.
 */
const PHRASE_BONUS = 6;

/**
 * Filler words, dropped before scoring.
 *
 * Both surfaces that use this take natural questions — the search box on /help,
 * and an AI agent, which passes the user's sentence straight through. Left in, they do
 * damage in both directions: "what" scores a title hit on "What this CRM is",
 * and — much worse — "does" appears in no article at all, so the every-term-must-
 * match rule below silently discards the correct answer. Measured: "what does
 * revenue mean" returned the wrong article first and dropped the right one
 * entirely, while "revenue" alone ranked it top.
 */
const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "can", "cant", "do", "does", "doing", "dont",
  "for", "from", "get", "had", "has", "have", "how", "i", "if", "in", "into", "is", "it", "its", "me",
  "mean", "means", "my", "of", "on", "or", "our", "should", "so", "that", "the", "their", "them", "then",
  "there", "these", "this", "to", "up", "use", "want", "was", "we", "what", "when", "where", "which",
  "who", "why", "will", "with", "you", "your",
]);

/** Drop filler, but never everything — a query of nothing but stopwords ("how do
 *  I") still has to search for something rather than matching every article. */
function meaningfulTerms(terms: string[]): string[] {
  const kept = terms.filter((t) => !STOPWORDS.has(t));
  return kept.length ? kept : terms;
}

/** Body text is expensive to flatten and never changes, so do it once. */
const BODY_CACHE = new Map<string, string>();
function bodyText(hit: HelpHit): string {
  let cached = BODY_CACHE.get(hit.href);
  if (cached === undefined) {
    cached = normalise(articleToPlainText(hit.article.body));
    BODY_CACHE.set(hit.href, cached);
  }
  return cached;
}

function scoreOne(hit: HelpHit, terms: string[], queryWords: Set<string>): number {
  const title = normalise(hit.article.title);
  const summary = normalise(hit.article.summary);
  const section = normalise(hit.section.title);
  const keywords = hit.article.keywords.map(normalise);
  const body = bodyText(hit);

  let total = 0;
  for (const term of terms) {
    let best = 0;
    if (startsWord(title, term)) best = FIELD_WEIGHT.title;
    else if (keywords.some((k) => startsWord(k, term))) best = FIELD_WEIGHT.keyword;
    else if (startsWord(summary, term)) best = FIELD_WEIGHT.summary;
    else if (startsWord(section, term)) best = FIELD_WEIGHT.section;
    else if (startsWord(body, term)) best = FIELD_WEIGHT.body;
    // Every term must land somewhere. Without this, a two-word query matches
    // anything containing either word and the results look arbitrary.
    if (best === 0) return 0;
    total += best;
  }

  // Checked against the UNFILTERED query words, so a phrase whose words are
  // stopwords on their own ("can't see") can still be recognised as a phrase.
  for (const keyword of keywords) {
    const words = keyword.split(" ").filter(Boolean);
    if (words.length >= 2 && words.every((w) => queryWords.has(w))) total += PHRASE_BONUS;
  }
  return total;
}

export function searchHelp(query: string, limit = 5): HelpSearchHit[] {
  const raw = normalise(query).split(" ").filter(Boolean);
  if (!raw.length || normalise(query).length < 2) return [];
  const terms = meaningfulTerms(raw);
  const queryWords = new Set(raw);

  const scored: { hit: HelpHit; score: number }[] = [];
  for (const hit of allArticles()) {
    const score = scoreOne(hit, terms, queryWords);
    if (score > 0) scored.push({ hit, score });
  }
  // Title as the tiebreak so the same query always returns the same order.
  scored.sort((a, b) => b.score - a.score || a.hit.article.title.localeCompare(b.hit.article.title));

  return scored.slice(0, limit).map(({ hit, score }) => ({
    href: hit.href,
    title: hit.article.title,
    summary: hit.article.summary,
    section: hit.section.title,
    score,
  }));
}
