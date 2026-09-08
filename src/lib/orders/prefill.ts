/**
 * Merging a customer's saved details into a quote's address form.
 *
 * Pure and separate from the editor so the one rule that matters here is
 * executable rather than a comment: **a field the operator has typed into is
 * never touched.**
 *
 * That rule is the whole feature. Prefilling saves re-typing an address the CRM
 * has held since the customer's first order; overwriting is worse than not
 * filling at all, because the operator may be deliberately shipping somewhere
 * else, or correcting exactly the bad address the store has on file. A form that
 * silently replaces what someone just typed teaches them to distrust it, and a
 * wrong delivery address is a parcel that does not arrive.
 */

export interface PrefillField {
  key: string;
  label: string;
}

export interface PrefillResult {
  /** The merged values to render. */
  next: Record<string, string>;
  /** Human labels of the fields that were actually filled — empty when nothing
   * changed, which is the signal to stay quiet rather than announce a no-op. */
  filled: string[];
}

/**
 * Fill only the blanks in `current` from `incoming`, over the given fields.
 *
 * Whitespace counts as blank on the CURRENT side (a stray space is not work
 * worth protecting) but is trimmed away on the INCOMING side (a stored value of
 * " " must not count as something to fill with).
 */
export function fillBlanks(
  current: Record<string, string>,
  incoming: Record<string, string | null | undefined>,
  fields: readonly PrefillField[],
): PrefillResult {
  const next = { ...current };
  const filled: string[] = [];
  for (const f of fields) {
    const value = (incoming[f.key] ?? "").trim();
    if (!value) continue;
    if ((next[f.key] ?? "").trim()) continue; // occupied — leave it alone
    next[f.key] = value;
    filled.push(f.label.toLowerCase());
  }
  return { next, filled };
}

/* ------------------------------------------------------------------ */
/* Who the operator is quoting — shown, not just used                  */
/* ------------------------------------------------------------------ */

/** The address fields as WooCommerce stores them, in the order they read aloud. */
const ADDRESS_ORDER = ["address_1", "address_2", "city", "state", "postcode", "country"] as const;

/**
 * The person's name for the identity banner, or null when the account carries
 * no name at all.
 *
 * Falls back to the company when there is no personal name — a trade account is
 * still a name worth showing, and "—" above the email box tells the operator
 * nothing about whether the lookup worked.
 */
export function contactDisplayName(contact: Record<string, string | null | undefined>): string | null {
  const person = [contact.first_name, contact.last_name]
    .map((v) => (v ?? "").trim())
    .filter(Boolean)
    .join(" ");
  return person || (contact.company ?? "").trim() || null;
}

/**
 * The account's address on one line, or null when nothing is on file.
 *
 * Deliberately NOT the form's current contents: this banner reports what the
 * store holds for this person, so it stays truthful while the operator edits the
 * fields below it to ship somewhere else. Reading the form back would make the
 * banner agree with itself no matter what, which is the same as showing nothing.
 */
export function formatAddressLine(contact: Record<string, string | null | undefined>): string | null {
  const parts = ADDRESS_ORDER.map((k) => (contact[k] ?? "").trim()).filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/** Keys a phone number can arrive under. `phone` is what `customer_contact`
 * holds; the others are what a Woo billing payload or an imported contact may
 * carry, and reading only the first would drop a mobile that is the only number
 * anyone actually answers. */
const PHONE_KEYS = ["phone", "mobile", "phone2", "billing_phone"] as const;

/**
 * Every distinct number on the account, in one string.
 *
 * Asked for twice in feedback (#30, #31) and shipped in neither: the quote
 * editor showed a name and an address and no way to ring the person, so
 * confirming a delivery meant leaving the page you were quoting from.
 *
 * Duplicates are dropped by their DIGITS, not their text — the same number
 * routinely appears as "07700 900123" and "+447700900123", and showing both
 * would read as two contacts to try.
 */
export function formatPhones(contact: Record<string, string | null | undefined>): string | null {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of PHONE_KEYS) {
    const raw = (contact[k] ?? "").trim();
    if (!raw) continue;
    // Compare on a national-ish tail: a leading 0 and a +44 country code are the
    // same subscriber, so the last 9 digits identify the line well enough to
    // deduplicate without pretending to be a phone-number library.
    const digits = raw.replace(/\D/g, "");
    const fingerprint = digits.length > 9 ? digits.slice(-9) : digits;
    if (!fingerprint || seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    out.push(raw);
  }
  return out.length ? out.join(" · ") : null;
}
