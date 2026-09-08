/** Loose input-shape checks shared by composer/recipient UIs. These decide what
 * an input LOOKS like (to route it), not whether it's deliverable. */

export function looksEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
}

export function looksPhone(s: string): boolean {
  return /^\+?[0-9][0-9\s()-]{6,}$/.test(s.trim());
}

/** Normalize a phone number to E.164 for providers that require it (Twilio).
 * Handles "+447…", "00447…", UK-local "07…" (default country +44) and bare
 * CC-prefixed digits. Returns null when the input can't be a phone number. */
export function normalizePhoneE164(raw: string, defaultCountry = "+44"): string | null {
  const t = raw.replace(/[\s().-]/g, "");
  if (/^\+[0-9]{7,15}$/.test(t)) return t;
  if (/^00[0-9]{7,15}$/.test(t)) return `+${t.slice(2)}`; // 00 international prefix
  if (/^0[0-9]{6,14}$/.test(t)) return `${defaultCountry}${t.slice(1)}`; // national format
  if (/^[0-9]{7,15}$/.test(t)) return `+${t}`; // bare digits — assume country code included
  return null;
}
