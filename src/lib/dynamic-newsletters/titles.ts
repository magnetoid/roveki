/**
 * Title normalising for "owned in any format".
 *
 * A shop often lists the hardback and the paperback as separate products, and
 * imported order lines may have no product link at all, so the title is the one
 * thing every format and every line has in common. Normalising ignores case,
 * accents, apostrophes, punctuation and spacing, treats "&" as "and", and drops
 * ONE trailing format label from a fixed list when it sits in brackets or after
 * a dash ("Dune (Hardback)", "Dune – Paperback"). A format word inside a title
 * ("Paperback Writer") is kept. Pure and client-safe.
 */

const FORMAT =
  "trade paperback|mass market paperback|hardback|hardcover|paperback|softcover|kindle edition|kindle|e-book|ebook|audiobook|audio book|audio cd|large print|board book";

const TRAILING_FORMAT = new RegExp(
  `\\s*(?:[(\\[]\\s*(?:${FORMAT})(?:\\s+edition)?\\s*[)\\]]|[-–—:]\\s*(?:${FORMAT})(?:\\s+edition)?)\\s*$`,
  "i",
);

export function normaliseTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(TRAILING_FORMAT, "")
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
