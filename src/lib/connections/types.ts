export type ConnectionId = "woocommerce" | "omnisend" | "twilio" | "telegram";

export interface ValidationResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  detail?: Record<string, unknown>;
}

export interface ConnectionInfo {
  id: ConnectionId;
  label: string;
  description: string;
  /** Whether the required credentials are present in the environment. */
  configured: boolean;
  /** Most recent validation result, if any. */
  ok: boolean | null;
  latencyMs: number | null;
  message: string | null;
  checkedAt: string | null;
  /** Connections that support writing expose an opt-in write switch (Omnisend). null = N/A. */
  writeEnabled?: boolean | null;
}
