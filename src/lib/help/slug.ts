/**
 * Route-segment handling for the guides.
 *
 * Next 16 does NOT auto-decode dynamic params. The guard around
 * decodeURIComponent is not defensive padding: an already-decoded value
 * containing a literal '%' throws, which is how the "no company found" bug
 * (d2380db) reached production. Guide slugs are kebab-case so decoding is
 * usually a no-op, but a hand-edited URL is not, and a throw here would be a 500
 * rather than a 404.
 */

/** Decode a route segment and canonicalise its case. Never throws. */
export function decodeSlug(seg: string): string {
  let out = seg;
  try {
    out = decodeURIComponent(seg);
  } catch {
    // Already decoded, or malformed — either way the raw segment is the best
    // guess and the caller will 404 on it if it isn't real.
  }
  return out.toLowerCase();
}

/** Is this a slug we would ever generate? Used to reject junk before a lookup. */
export function isCleanSlug(s: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
}
