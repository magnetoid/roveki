/**
 * Google Analytics 4 Data API client — service-account auth (JWT → OAuth
 * token), no SDK dependency, read-only scope. Reuses the SAME service-account
 * key as Drive backups (googleServiceAccountJson); the account just needs
 * Viewer access on the GA4 property (Admin → Property access management).
 */
import { createSign } from "node:crypto";
import { fetchWithRetry } from "@/lib/http";
import { getCredentials } from "@/lib/settings";
import type { ValidationResult } from "@/lib/connections/types";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

export interface Ga4Config {
  account: ServiceAccount;
  propertyId: string; // numeric, e.g. "123456789"
}

export async function getGa4Config(): Promise<Ga4Config | null> {
  const c = await getCredentials();
  if (!c.googleServiceAccountJson || !c.ga4PropertyId) return null;
  try {
    const account = JSON.parse(c.googleServiceAccountJson) as ServiceAccount;
    if (!account.client_email || !account.private_key) return null;
    return { account, propertyId: c.ga4PropertyId.replace(/^properties\//, "") };
  } catch {
    return null;
  }
}

export async function isGa4Configured(): Promise<boolean> {
  return (await getGa4Config()) !== null;
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** Mint a short-lived read-only access token from the service-account key. */
async function accessToken(account: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const signature = signer.sign(account.private_key).toString("base64url");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${signature}`,
    }),
    // Bound the token exchange so a stalled Google endpoint can't hang the
    // request — preserves the analytics page's graceful-off behaviour.
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("Google returned no access token.");
  return data.access_token;
}

/* GA4 Data API request/response shapes (only what we use). */
export interface Ga4ReportRequest {
  dateRanges: { startDate: string; endDate: string }[];
  dimensions?: { name: string }[];
  metrics: { name: string }[];
  orderBys?: unknown[];
  limit?: number;
}
export interface Ga4Row {
  dimensionValues?: { value?: string }[];
  metricValues?: { value?: string }[];
}

/** POST properties/{id}:runReport. Read-only; retried (GETs semantics-wise). */
export async function runReport(cfg: Ga4Config, body: Ga4ReportRequest): Promise<Ga4Row[]> {
  const token = await accessToken(cfg.account);
  const res = await fetchWithRetry(
    `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(cfg.propertyId)}:runReport`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 1, baseDelayMs: 600, timeoutMs: 20_000 },
  );
  const data = (await res.json().catch(() => ({}))) as { rows?: Ga4Row[]; error?: { message?: string } };
  if (!res.ok) throw new Error(data.error?.message ?? `GA4 API ${res.status}`);
  return data.rows ?? [];
}

/** Live check for the Connections panel — cheap metadata read proves the key,
 * the API being enabled AND access to the specific property. */
export async function validateGa4(): Promise<ValidationResult> {
  const start = performance.now();
  const ms = () => Math.round(performance.now() - start);
  const cfg = await getGa4Config();
  if (!cfg) return { ok: false, latencyMs: 0, message: "Add the service-account key and a GA4 property ID." };
  try {
    const token = await accessToken(cfg.account);
    const res = await fetchWithRetry(
      `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(cfg.propertyId)}/metadata`,
      { method: "GET", headers: { authorization: `Bearer ${token}` } },
      { retries: 1, baseDelayMs: 500, timeoutMs: 15_000 },
    );
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      const hint =
        res.status === 403
          ? " — add the service-account email as Viewer on the GA4 property and enable the Analytics Data API."
          : "";
      return { ok: false, latencyMs: ms(), message: (d.error?.message ?? `GA4 ${res.status}`) + hint };
    }
    return { ok: true, latencyMs: ms(), message: `Connected to property ${cfg.propertyId}.` };
  } catch (err) {
    return { ok: false, latencyMs: ms(), message: err instanceof Error ? err.message : String(err) };
  }
}
