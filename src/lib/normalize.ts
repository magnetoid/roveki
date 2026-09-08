/**
 * Normalize a possibly-missing email: trim + lowercase, or null when it isn't
 * email-shaped (must contain "@" with no whitespace — the same key shape the
 * woo pipeline and manual-contact creation use). Shared by the inbound / chat /
 * tracking / omnisend identity paths that each previously defined a private
 * `normEmail`, and by `keyFromEmail` in @/lib/crm/contacts.
 */
export function emailOrNull(e?: string | null): string | null {
  const t = e?.trim().toLowerCase();
  return t && t.includes("@") && !/\s/.test(t) ? t : null;
}

/** Trim a possibly-missing string and cap its length; null when empty. */
export function clean(v: string | null | undefined, max: number): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  return t ? t.slice(0, max) : null;
}
