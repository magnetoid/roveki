/** Connector registry types (client-safe). Definitions live in ./connector-defs,
 * validators in ./connector-validators, runtime in ./registry. */
import type { ValidationResult } from "@/lib/connections/types";
import type { ConnectorStat } from "./stats";

export type ConnectorId =
  | "woocommerce"
  | "omnisend"
  | "twilio"
  | "telegram"
  | "smtp"
  | "imap"
  | "resend"
  | "livechat"
  | "webpush"
  | "wordpress"
  | "stripe"
  | "superpayments"
  | "leadfinder"
  | "hunter"
  | "ai"
  | "gdrive"
  | "ga4"
  | "turnstile";

export interface ConnectorField {
  /** StringCredentialKey in the settings blob — saved via /api/settings/credentials. */
  key: string;
  label: string;
  type: "text" | "password";
  placeholder?: string;
  help?: string;
  required?: boolean;
}

export interface ConnectorGuide {
  /** One-line "what you need" intro. */
  intro: string;
  /** Numbered how-to-connect steps shown in the modal. */
  steps: string[];
  docsUrl?: string;
  docsLabel?: string;
}

export interface ConnectorDef {
  id: ConnectorId;
  name: string;
  category: "Data sources" | "Channels" | "Website" | "Payments" | "Lead generation" | "AI" | "Backups" | "Security";
  description: string;
  fields: ConnectorField[];
  guide: ConnectorGuide;
  configured: () => Promise<boolean>;
  /** Live check against the provider; null = presence-only (no API to call). */
  test: (() => Promise<ValidationResult>) | null;
}

/** A ready-to-paste value shown in the modal (webhook URL, embed snippet…). */
export interface ConnectorResource {
  label: string;
  value: string;
  /** Render as a code block instead of a one-line row. */
  multiline?: boolean;
}

/** Serializable widget/modal view for the client. */
export interface ConnectorView {
  id: ConnectorId;
  name: string;
  category: string;
  description: string;
  fields: ConnectorField[];
  guide: ConnectorGuide;
  configured: boolean;
  /** Widget light: green = last test ok, red = configured but failing/untestable, gray = not configured. */
  light: "green" | "red" | "gray";
  lastTest: { ok: boolean; message: string | null; checkedAt: string | null } | null;
  stats: ConnectorStat[];
  /** Current (masked) values keyed by field key — placeholders in the modal. */
  masked: Record<string, string | null>;
  /** Copy-paste resources for this connector (webhook URLs, embed snippet). */
  resources: ConnectorResource[];
  /** Connectors with a master write switch (Omnisend, WordPress): its state
   * (null = the connector has no write switch). */
  writeEnabled: boolean | null;
  /** POST endpoint that toggles the write switch above (null when writeEnabled is null). */
  writeEndpoint: string | null;
  /** WordPress pairing state (null for every other connector), shown so an admin
   * can check the handshake came from their store — the one check trust-on-first-use
   * can't make for itself. `pairedFrom` is SELF-REPORTED by the claimant (forgeable);
   * `pairedIp` is observed, so it is the half worth trusting. */
  pairing: {
    paired: boolean;
    pairedFrom: string | null;
    pairedIp: string | null;
    pairedAt: string | null;
    windowOpenUntil: string | null;
  } | null;
}
