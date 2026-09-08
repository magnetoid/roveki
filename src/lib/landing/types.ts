/**
 * Landing-pages domain types (client-safe — no DB import; schema.ts imports
 * these for the jsonb column shapes).
 */

export type LandingStatus = "draft" | "published" | "archived";

export interface LandingSeo {
  title?: string;
  description?: string;
  /** Absolute URL to an OG/social image. */
  ogImage?: string;
}

/** Lead-capture form config. The public page renders a fixed set of fields
 * (name/email/phone/company/message + a consent checkbox); this controls the
 * post-submit behaviour and where the lead lands. */
export interface LandingFormConfig {
  enabled: boolean;
  /** Tag applied to the contact on submit (fires tag_added automations). */
  tag: string;
  /** Consent-checkbox label — snapshotted onto each submission as the opt-in record. */
  consentText: string;
  /** Whether the consent checkbox must be ticked to submit. */
  consentRequired: boolean;
  /** Shown in place of the form after a successful submit. */
  successMessage: string;
  /** Optional redirect instead of the success message. */
  redirectUrl?: string;
  /** Who to notify of a new lead. */
  notify: "staff" | "none";
}

export const DEFAULT_FORM_CONFIG: LandingFormConfig = {
  enabled: true,
  tag: "",
  consentText: "I agree to be contacted about products and offers.",
  consentRequired: true,
  successMessage: "Thanks — we'll be in touch shortly.",
  notify: "staff",
};

/** Slug rules: lowercase alphanumeric + hyphens, 1–64 chars, no leading/trailing hyphen. */
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function normalizeSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}
