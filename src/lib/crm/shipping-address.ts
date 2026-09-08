/** §3 — resolve the address shown on the profile: prefer the latest order's
 * shipping JSONB (Woo keys), fall back to the customer_contact row. Pure. */
import type { ProfileContact } from "./customer-profile";

const clean = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length ? t : null;
};

function hasAny(c: ProfileContact | null): boolean {
  if (!c) return false;
  return Boolean(c.company || c.address1 || c.address2 || c.city || c.postcode || c.state || c.country);
}

/** Map a raw Woo shipping JSONB object (address_1, postcode, …) to ProfileContact. */
export function resolveShippingAddress(
  shipping: unknown,
  fallback: ProfileContact | null,
): ProfileContact | null {
  if (shipping && typeof shipping === "object" && !Array.isArray(shipping)) {
    const s = shipping as Record<string, unknown>;
    const mapped: ProfileContact = {
      phone: clean(s.phone) ?? fallback?.phone ?? null,
      company: clean(s.company),
      address1: clean(s.address_1),
      address2: clean(s.address_2),
      city: clean(s.city),
      state: clean(s.state),
      postcode: clean(s.postcode),
      country: clean(s.country),
    };
    if (hasAny(mapped)) return mapped;
  }
  return hasAny(fallback) ? fallback : null;
}

/** Single-line address string for display / map link. */
export function formatAddressLine(c: ProfileContact | null): string {
  if (!c) return "";
  return [
    c.address1,
    c.address2,
    [c.city, c.postcode].filter(Boolean).join(" "),
    c.state,
    c.country,
  ]
    .filter(Boolean)
    .join(", ");
}
