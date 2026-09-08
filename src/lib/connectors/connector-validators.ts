/** Connector live-test validators + ok/fail helpers, reused by ./connector-defs. */
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { getCredentials, getSmtpConfig, getLeadFinderConfig } from "@/lib/settings";
import { sharedGoogleAccessToken } from "@/lib/email/shared-google";
import { verifyGoogleKey } from "@/lib/leadfinder/places";
import { verifyHunterKey, verifyCompaniesHouseKey } from "@/lib/leadfinder/enrich";
import type { ValidationResult } from "@/lib/connections/types";

export const ok = (message: string, latencyMs = 0): ValidationResult => ({ ok: true, latencyMs, message });
export const fail = (message: string): ValidationResult => ({ ok: false, latencyMs: 0, message });

/** Adapt the {ok, error?} verifiers (Stripe/Super/Lead Finder) to ValidationResult. */
export async function adapt(
  run: () => Promise<{ ok: boolean; error?: string; mode?: string }>,
  okMsg: string,
): Promise<ValidationResult> {
  const started = Date.now();
  const r = await run();
  return r.ok
    ? ok(r.mode ? `${okMsg} (${r.mode} mode)` : okMsg, Date.now() - started)
    : fail(r.error ?? "Verification failed.");
}

export async function verifySmtp(): Promise<ValidationResult> {
  const cfg = await getSmtpConfig();
  if (!cfg) return fail("SMTP is not configured.");
  const started = Date.now();
  try {
    const transport = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: { user: cfg.user, pass: cfg.password },
      connectionTimeout: 10_000,
    });
    await transport.verify();
    transport.close();
    return ok(`Logged in to ${cfg.host} as ${cfg.user}.`, Date.now() - started);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "SMTP login failed.");
  }
}

export async function verifyImap(): Promise<ValidationResult> {
  const started = Date.now();
  // Prefer the one-click Google connection (XOAUTH2) when it's set.
  let google: { email: string; accessToken: string } | null;
  try {
    google = await sharedGoogleAccessToken();
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Google token refresh failed.");
  }
  if (google) {
    const client = new ImapFlow({
      host: "imap.gmail.com",
      port: 993,
      secure: true,
      auth: { user: google.email, accessToken: google.accessToken },
      logger: false,
    });
    try {
      await client.connect();
      await client.logout();
      return ok(`Signed in to Gmail as ${google.email} (Google).`, Date.now() - started);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "Gmail (Google) login failed.");
    }
  }
  const c = await getCredentials();
  if (!c.imapHost || !c.imapUser || !c.imapPassword) return fail("IMAP is not configured.");
  const client = new ImapFlow({
    host: c.imapHost,
    port: Number(c.imapPort) || 993,
    secure: c.imapSecure !== "false",
    auth: { user: c.imapUser, pass: c.imapPassword },
    logger: false,
  });
  try {
    await client.connect();
    await client.logout();
    return ok(`Logged in to ${c.imapHost} as ${c.imapUser}.`, Date.now() - started);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "IMAP login failed.");
  }
}

export async function testLeadFinder(): Promise<ValidationResult> {
  const cfg = await getLeadFinderConfig();
  if (!cfg.googleMapsApiKey) return fail("Google Maps API key is not set.");
  const started = Date.now();
  const [google, hunter, ch] = await Promise.all([
    verifyGoogleKey(cfg.googleMapsApiKey),
    cfg.hunterApiKey ? verifyHunterKey(cfg.hunterApiKey) : Promise.resolve(null),
    cfg.companiesHouseApiKey ? verifyCompaniesHouseKey(cfg.companiesHouseApiKey) : Promise.resolve(null),
  ]);
  const part = (name: string, r: { ok: boolean; error?: string } | null) =>
    r === null ? null : `${name} ${r.ok ? "✓" : `✗ ${r.error ?? ""}`.trim()}`;
  const message = [part("Google Places", google), part("Hunter", hunter), part("Companies House", ch)]
    .filter(Boolean)
    .join(" · ");
  const allOk = google.ok && (hunter?.ok ?? true) && (ch?.ok ?? true);
  return { ok: allOk, latencyMs: Date.now() - started, message };
}

/** Live-test the standalone Hunter.io connector key against the Hunter account API. */
export async function verifyHunter(): Promise<ValidationResult> {
  const cfg = await getLeadFinderConfig();
  if (!cfg.hunterApiKey) return fail("Hunter.io API key is not set.");
  const started = Date.now();
  const r = await verifyHunterKey(cfg.hunterApiKey);
  return r.ok ? ok("Hunter.io key is valid.", Date.now() - started) : fail(r.error ?? "Hunter verification failed.");
}

export async function isAiConfigured(): Promise<boolean> {
  const c = await getCredentials();
  return Boolean(c.anthropicApiKey || c.aiGatewayApiKey || process.env.VERCEL);
}
