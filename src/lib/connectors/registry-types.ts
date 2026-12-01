/** Connector registry types (client-safe). Definitions live in ./connector-defs,
 * validators in ./connector-validators, runtime in ./registry. */
import type { ValidationResult } from "@/lib/connections/types";
import type { ConnectorStat } from "./stats";

export type ConnectorId =
  | "woocommerce"
  | "medusa"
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

/** What one data source did on a pipeline run. "skipped" is a first-class
 *  outcome: an integration that is simply absent is not a failure. */
export interface ConnectorIngestResult {
  status: "success" | "error" | "skipped";
  /** One line for the pipeline's log and skip list. */
  detail?: string;
}

/**
 * A connector's READ-ONLY import step.
 *
 * Present only on connectors that are a source of data; its absence means
 * "nothing to pull". This is what makes the pipeline modular — it iterates the
 * registry instead of naming WooCommerce, so a new source is a registry entry
 * rather than an edit to the orchestration.
 */
export interface ConnectorIngest {
  /** Run order, lowest first. Sources run sequentially so a later one can build
   *  on what an earlier one imported. */
  order: number;
  /** Opt out of a run type — e.g. a heavy backfill that only belongs on "full". */
  runsOn?: (type: "full" | "incremental") => boolean;
  /**
   * True when a FAILURE of this source must stop the recompute.
   *
   * Only for sources that write the tables the rebuild reads. A half-written
   * order batch would otherwise propagate into every derived figure, which is
   * the specific corruption this flag exists to prevent — an outage at a source
   * the rebuild does not read must never block it.
   */
  blocksRecompute?: boolean;
  pull: (opts: {
    type: "full" | "incremental";
    trigger: "manual" | "scheduled";
    /** Wall-clock this source may use. undefined = unbounded (manual/scripts). */
    budgetMs?: number;
  }) => Promise<ConnectorIngestResult>;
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
  /** Read-only import step, for connectors that are a data source. */
  ingest?: ConnectorIngest;
  /** Exists only because of an online store: hidden from the list while the Online store plugin is off. */
  store?: boolean;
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
