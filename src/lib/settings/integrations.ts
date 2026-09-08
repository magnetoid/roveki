/** settings/integrations.ts — external-service config accessors (Stripe, Super
 * Payments, Lead Finder, Google Calendar, Chat widget, Twilio, Telegram, Resend,
 * Web Push, SMTP/IMAP, shared Google mailbox, Turnstile, WordPress). Reads/writes
 * via ./core only. */
import { randomBytes } from "node:crypto";
import {
  getCredentials,
  readStored,
  mergeCredentials,
  claimWordpressPushSecret,
  clean,
  type Credentials,
} from "./core";
import { publicBaseUrl } from "./branding";
import { encryptSecret, decryptSecret } from "@/lib/crypto";

/** Effective Stripe config: DB value wins, else env. mode is inferred from the key prefix. */
export async function getStripeConfig(): Promise<{
  secretKey: string | null;
  webhookSecret: string | null;
  configured: boolean;
  mode: "live" | "test" | null;
}> {
  const c = await getCredentials();
  const secretKey = c.stripeSecretKey ?? null;
  // Classify by the "_live_" segment, not an "sk_live" prefix — restricted keys
  // (rk_live_…) are also live and must not read as test, or an operator could
  // send real invoices believing they're in test mode.
  const mode = secretKey ? (/_live_/.test(secretKey) ? "live" : "test") : null;
  return { secretKey, webhookSecret: c.stripeWebhookSecret ?? null, configured: Boolean(secretKey), mode };
}

export interface SuperConfig {
  secretKey: string | null;
  brandId: string | null;
  webhookSecret: string | null;
  configured: boolean; // needs a key AND a brand id to create links
  mode: "live" | "test" | null;
  baseUrl: string; // API base, chosen from the key prefix
}

/** Super Payments config (DB-backed, env fallback). Mode + base URL come from the
 * key prefix: sk_prod_ → live api, sk_test_ → test api. */
export async function getSuperConfig(): Promise<SuperConfig> {
  const c = await getCredentials();
  const secretKey = c.superSecretKey ?? null;
  const live = Boolean(secretKey && secretKey.startsWith("sk_prod"));
  return {
    secretKey,
    brandId: c.superBrandId ?? null,
    webhookSecret: c.superWebhookSecret ?? null,
    configured: Boolean(secretKey && c.superBrandId),
    mode: secretKey ? (live ? "live" : "test") : null,
    baseUrl: live ? "https://api.superpayments.com/2026-04-01" : "https://api.test.superpayments.com/2026-04-01",
  };
}

export async function isSuperConfigured(): Promise<boolean> {
  const c = await getCredentials();
  return Boolean(c.superSecretKey && c.superBrandId);
}

export interface LeadFinderConfig {
  googleMapsApiKey: string | null; // required — Places API (New) search
  hunterApiKey: string | null; // optional — Hunter.io email enrichment
  companiesHouseApiKey: string | null; // optional — UK company registry enrichment
  configured: boolean; // usable once the Google key is set
  demo: boolean; // key is the "demo" sentinel — simulate search + enrichment
}

/** True when the Lead Finder key is the demo sentinel (case-insensitive) — runs
 * on realistic sample data instead of hitting Google / Hunter. */
export function isLeadFinderDemoKey(key: string | null | undefined): boolean {
  return (key ?? "").trim().toLowerCase() === "demo";
}

/** Lead Finder plugin config (DB-backed, env fallback). Google key is the only
 * hard requirement; Hunter + Companies House unlock extra enrichment. */
export async function getLeadFinderConfig(): Promise<LeadFinderConfig> {
  const c = await getCredentials();
  return {
    googleMapsApiKey: c.googleMapsApiKey ?? null,
    hunterApiKey: c.hunterApiKey ?? null,
    companiesHouseApiKey: c.companiesHouseApiKey ?? null,
    configured: Boolean(c.googleMapsApiKey),
    demo: isLeadFinderDemoKey(c.googleMapsApiKey),
  };
}

export interface GoogleCalendarConfig {
  clientId: string | null;
  clientSecret: string | null;
  /** True once the app-level OAuth client id/secret are both present. */
  configured: boolean;
  /** True once those credentials have actually been verified against Google (or a
   * user connected). This — not `configured` — gates the per-user Connect button. */
  verified: boolean;
  /** ISO time of the last successful verification, or null. */
  verifiedAt: string | null;
}

/** Google Calendar OAuth app config (app-level client id/secret). Individual
 * users connect their own Google account on top of this. */
export async function getGoogleCalendarConfig(): Promise<GoogleCalendarConfig> {
  const [c, s] = await Promise.all([getCredentials(), readStored()]);
  const configured = Boolean(c.googleClientId && c.googleClientSecret);
  const verifiedAt = clean(s.googleOAuthVerifiedAt) ?? null;
  return {
    clientId: c.googleClientId ?? null,
    clientSecret: c.googleClientSecret ?? null,
    configured,
    verified: configured && Boolean(verifiedAt),
    verifiedAt,
  };
}

/** Record (or clear) that the Google OAuth app verified against Google. Stored in
 * the settings blob (not a secret); gates the per-user Connect button. */
export async function setGoogleOAuthVerifiedAt(at: string | null): Promise<void> {
  if (at) await mergeCredentials({ googleOAuthVerifiedAt: at });
  else await mergeCredentials({}, ["googleOAuthVerifiedAt"]);
}

/** The live-chat widget is enabled once a publishable site key is set. */
export async function isChatConfigured(): Promise<boolean> {
  const c = await getCredentials();
  return Boolean(c.chatWidgetKey);
}
/** The configured widget key (or null) — used by the public widget endpoints to authorize. */
export async function chatWidgetKey(): Promise<string | null> {
  const c = await getCredentials();
  return c.chatWidgetKey ?? null;
}

export interface ChatWidgetConfig {
  key: string | null;
  greeting: string;
  accentColor: string;
  launcherText: string | null;
  requireEmail: boolean;
  showOnMobile: boolean;
  configured: boolean;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Resolved live-chat widget config (key + appearance), with safe defaults. The
 * accent is validated to a #rrggbb hex so it can be interpolated straight into
 * the embed CSS without escaping. All values are publishable. */
export async function getChatConfig(): Promise<ChatWidgetConfig> {
  const c = await getCredentials();
  const accent = c.chatAccentColor && HEX.test(c.chatAccentColor.trim()) ? c.chatAccentColor.trim() : "#2563eb";
  return {
    key: c.chatWidgetKey ?? null,
    greeting: (c.chatGreeting ?? "").trim() || "Chat with us",
    accentColor: accent,
    launcherText: (c.chatLauncherText ?? "").trim() || null,
    requireEmail: c.chatRequireEmail === "true",
    showOnMobile: c.chatShowOnMobile !== "false",
    configured: Boolean(c.chatWidgetKey),
  };
}

/** Twilio is usable when we have credentials + at least one sender (SMS or WhatsApp). */
export async function isTwilioConfigured(): Promise<boolean> {
  const c = await getCredentials();
  // Master switch off → treat Twilio as unavailable everywhere (SMS/WhatsApp/calls
  // hide) without deleting the credentials. isTwilioEnabled() below reads the flag.
  if (c.twilioEnabled === false) return false;
  return Boolean(
    c.twilioAccountSid &&
      c.twilioAuthToken &&
      (c.twilioSmsFrom || c.twilioWhatsappFrom || c.twilioMessagingServiceSid),
  );
}

/** Master on/off for the Twilio connector (default on). Distinct from
 * isTwilioConfigured (which also needs credentials): the connector modal toggles
 * this so a disabled-but-configured Twilio can be turned back on. */
export async function isTwilioEnabled(): Promise<boolean> {
  const c = await getCredentials();
  return c.twilioEnabled !== false;
}
/** Telegram broadcast is usable when we have a bot token + a target channel/chat. */
export async function isTelegramConfigured(): Promise<boolean> {
  const c = await getCredentials();
  return Boolean(c.telegramBotToken && c.telegramChatId);
}

/** Resend (bulk email) config — getCredentials already applies the env
 * fallback (RESEND_API_KEY / NOTIFY_FROM). Returns null unless BOTH the API
 * key and a From address are available. */
export async function getResendConfig(): Promise<{ apiKey: string; from: string } | null> {
  const c = await getCredentials();
  return c.resendApiKey && c.resendFrom ? { apiKey: c.resendApiKey, from: c.resendFrom } : null;
}
export async function isResendConfigured(): Promise<boolean> {
  return (await getResendConfig()) !== null;
}

/** Web Push is usable once a VAPID keypair is set. */
export async function isPushConfigured(): Promise<boolean> {
  const c = await getCredentials();
  return Boolean(c.vapidPublicKey && c.vapidPrivateKey);
}
/** VAPID config for signing pushes + the public key for the website snippet. */
export async function getPushConfig(): Promise<{
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
  configured: boolean;
}> {
  const c = await getCredentials();
  // Fall back to the app's own (white-label) URL — a valid https VAPID subject —
  // rather than hardcoding a specific customer's domain.
  const base = await publicBaseUrl();
  const fallbackSubject = base.startsWith("https://") ? base : "mailto:webpush@localhost";
  return {
    publicKey: c.vapidPublicKey ?? null,
    privateKey: c.vapidPrivateKey ?? null,
    subject: c.vapidSubject?.trim() || fallbackSubject,
    configured: Boolean(c.vapidPublicKey && c.vapidPrivateKey),
  };
}

/** Last check-in the installed WordPress plugin reported to us (or undefined). */
export async function getWordpressStatus(): Promise<Credentials["wordpressStatus"]> {
  const s = await readStored();
  return s.wordpressStatus;
}
/** The state of the last VERIFIED (HMAC-signed) check-in — what the store-write
 * gate reads. Separate from the display status so no unsigned caller can touch it. */
export async function getWordpressVerified(): Promise<{
  at: string | null;
  pluginVersion: string | null;
  wooActive: boolean | undefined;
}> {
  const c = await getCredentials();
  return {
    at: c.wordpressVerifiedAt ?? null,
    pluginVersion: c.wordpressVerifiedPluginVersion ?? null,
    wooActive: c.wordpressVerifiedWooActive,
  };
}

/**
 * Record the WordPress plugin's health ping (site URL, versions, Woo state).
 *
 * `verified` says the ping's body carried a valid HMAC signature from the paired
 * secret. Only a verified ping writes the `wordpressVerified*` keys the
 * store-write gate reads; an unverified one refreshes the display fields ONLY and
 * never names those keys, so it cannot affect them in either direction. That
 * asymmetry is the point: this route is authenticated by the publishable site key
 * (public in the storefront's HTML), so anyone can post here — but nobody without
 * the paired secret can make the write channel look ready, or make it look dead.
 *
 * Note it writes flat keys and never reads first. An earlier version nested the
 * verified fields inside `wordpressStatus` and carried them forward across the
 * unverified path; because `mergeCredentials` merges shallowly, that was a
 * read-modify-write of the whole object off a cached read — so a well-timed
 * unsigned ping could carry a stale verified block forward or drop it entirely,
 * disarming the channel it was meant to protect.
 */
export async function setWordpressStatus(
  status: NonNullable<Credentials["wordpressStatus"]>,
  verified = false,
): Promise<void> {
  // Atomic merge: this fires unattended (WordPress health ping) and must never
  // clobber an admin's concurrent credential save (only touches these keys).
  await mergeCredentials({
    wordpressStatus: status,
    ...(verified
      ? {
          wordpressVerifiedAt: status.lastSeenAt,
          wordpressVerifiedPluginVersion: status.pluginVersion,
          wordpressVerifiedWooActive: status.wooActive === true,
        }
      : {}),
  });
}

/** The HMAC secret the WordPress plugin signs its push events with, or null. */
export async function getWordpressPushSecret(): Promise<string | null> {
  return (await getCredentials()).wordpressPushSecret ?? null;
}

/** Whether /api/track refuses events lacking a valid plugin-signed token. */
export async function getTrackRequireSignature(): Promise<boolean> {
  return (await readStored()).trackRequireSignature === true;
}
/** Toggle track-signature enforcement (admin; see /settings/tracking). */
export async function setTrackRequireSignature(on: boolean): Promise<void> {
  await mergeCredentials({ trackRequireSignature: on });
}

/** How long an admin-opened pairing window stays open. */
const PAIRING_WINDOW_MS = 10 * 60_000;

/** Open a ~10-minute pairing window: only during it will the next health handshake
 * be handed a freshly-minted push secret. Admin-initiated (ADR 0026 hardening). */
export async function openWordpressPairingWindow(): Promise<{ until: string }> {
  const until = new Date(Date.now() + PAIRING_WINDOW_MS).toISOString();
  await mergeCredentials({ wordpressPairingUntil: until });
  return { until };
}

/**
 * Pairing state for the connector UI: whether paired, when an open window closes,
 * and who claimed the secret — surfaced so an admin can sanity-check that the
 * pairing went to their store.
 *
 * `pairedFrom` is the claimant's OWN self-reported site URL and is therefore
 * untrusted — anyone racing the window can claim to be the real store. It is
 * shown alongside `pairedIp`, which the claimant cannot choose, and the UI labels
 * both as "reported by the caller" rather than as proof.
 */
export async function getWordpressPairingState(): Promise<{
  paired: boolean;
  windowOpenUntil: string | null;
  pairedFrom: string | null;
  pairedIp: string | null;
  pairedAt: string | null;
}> {
  const c = await getCredentials();
  const open = !!c.wordpressPairingUntil && new Date(c.wordpressPairingUntil).getTime() > Date.now();
  return {
    paired: !!c.wordpressPushSecret,
    windowOpenUntil: open ? c.wordpressPairingUntil! : null,
    pairedFrom: c.wordpressPairedFrom ?? null,
    pairedIp: c.wordpressPairedIp ?? null,
    pairedAt: c.wordpressPairedAt ?? null,
  };
}

/**
 * Provisioning for the health handshake: return the stored push secret if one
 * exists (fresh:false — never re-expose it). If none exists, mint + hand it back
 * (fresh:true) ONLY while an admin-opened pairing window is open — so a bearer of
 * the publishable site key can't obtain the write-capable secret outside a short,
 * admin-chosen window (ADR 0026 hardening). Outside a window with no secret, hand
 * back nothing; the plugin stays read-only until the admin opens a window.
 *
 * Minting CLOSES the window immediately, in the SAME statement that writes the
 * secret: a window is a one-shot invitation, not a ten-minute period in which
 * anyone holding the public site key can keep trying, and a check-then-write
 * would let two overlapping handshakes both mint (the plugin then holds one
 * secret while we store the other — unrecoverable without a manual re-pair).
 * We also record who claimed it so the connector card can show the admin.
 */
export async function provisionWordpressPushSecret(claimant?: {
  site?: string;
  ip?: string;
}): Promise<{ secret: string; fresh: boolean }> {
  const existing = (await getCredentials()).wordpressPushSecret;
  if (existing) return { secret: existing, fresh: false };
  const secret = randomBytes(32).toString("hex");
  const won = await claimWordpressPushSecret(secret, { from: claimant?.site, ip: claimant?.ip });
  if (!won) {
    // Either no window was open, or another handshake claimed it first. Re-read:
    // if a secret now exists it isn't ours to hand out, and we never re-expose it.
    return { secret: "", fresh: false };
  }
  return { secret, fresh: true };
}

/** Clear the push secret so the next handshake re-provisions (rotation). Also
 * drops track-signature enforcement: with no secret every event verifies as
 * "unpaired" (accepted), so leaving the toggle ON would silently show a protection
 * that no longer exists — the admin re-enables after re-pairing. Does NOT open a
 * window; the caller (the Pair action) opens one so re-pairing is deliberate. */
export async function clearWordpressPushSecret(): Promise<void> {
  await mergeCredentials({ trackRequireSignature: false }, ["wordpressPushSecret"]);
}

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  secure: boolean;
  from: string;
}

/** SMTP send config (Gmail etc.), or null when not configured. */
export async function getSmtpConfig(): Promise<SmtpConfig | null> {
  const c = await getCredentials();
  if (!c.smtpHost || !c.smtpUser || !c.smtpPassword) return null;
  const port = Number(c.smtpPort) || 465;
  return {
    host: c.smtpHost,
    port,
    user: c.smtpUser,
    password: c.smtpPassword,
    // Default: implicit TLS on 465, STARTTLS otherwise. Explicit smtpSecure wins.
    secure: c.smtpSecure ? c.smtpSecure === "true" : port === 465,
    from: c.smtpFrom?.trim() || c.smtpUser,
  };
}

export async function isSmtpConfigured(): Promise<boolean> {
  const c = await getCredentials();
  return Boolean(c.smtpHost && c.smtpUser && c.smtpPassword);
}

/** The shared company inbox connected via Google OAuth (one-click), or null.
 * Returns the DECRYPTED refresh token — server-only, callers are the poll/send
 * paths. A token that can't be decrypted (e.g. AUTH_SECRET rotated) is treated
 * as "not connected" so mail falls back to any password-based config. */
export async function getSharedGoogleMailbox(): Promise<{ email: string; refreshToken: string } | null> {
  const c = await getCredentials();
  if (!c.imapGoogleEmail || !c.imapGoogleToken) return null;
  let refreshToken: string;
  try {
    refreshToken = decryptSecret(c.imapGoogleToken);
  } catch {
    return null;
  }
  return { email: c.imapGoogleEmail, refreshToken };
}

/** Persist the shared-inbox Google connection (refresh token encrypted at rest). */
export async function setSharedGoogleMailbox(email: string, refreshToken: string): Promise<void> {
  await mergeCredentials({ imapGoogleEmail: email, imapGoogleToken: encryptSecret(refreshToken) });
}

/** Disconnect the shared-inbox Google connection. */
export async function clearSharedGoogleMailbox(): Promise<void> {
  await mergeCredentials({}, ["imapGoogleEmail", "imapGoogleToken", "imapSharedLastUid", "imapSharedUidValidity"]);
}

/** Shared-inbox poller watermark (both the Google and manual-IMAP paths). */
export async function getSharedImapWatermark(): Promise<{ lastUid: number; uidValidity: string } | null> {
  const c = await getCredentials();
  const lastUid = Number(c.imapSharedLastUid);
  if (!c.imapSharedUidValidity || !Number.isFinite(lastUid)) return null;
  return { lastUid, uidValidity: c.imapSharedUidValidity };
}

export async function setSharedImapWatermark(wm: { lastUid: number; uidValidity: string }): Promise<void> {
  await mergeCredentials({ imapSharedLastUid: String(wm.lastUid), imapSharedUidValidity: wm.uidValidity });
}

export interface TurnstileConfig {
  siteKey: string | null;
  secretKey: string | null;
  configured: boolean;
}

/** Cloudflare Turnstile config. `configured` requires BOTH keys — the login
 * widget needs the site key and server-side verification needs the secret; with
 * only one set the form would show a challenge that can never be verified, so we
 * treat that as off and leave login untouched.
 *
 * Gated to production. A Turnstile site key is locked in the Cloudflare
 * dashboard to an explicit hostname allowlist, which never includes the
 * ephemeral `*.vercel.app` host of a preview deploy — so on preview the widget
 * loops the challenge forever and can never mint a token, locking the team out
 * of their own preview (and the server check fails closed on the missing token).
 * Turnstile only defends the production login from credential-stuffing, so we
 * treat it as off outside production (graceful-off, per the charter). `VERCEL_ENV`
 * is unset locally and in tests → enabled there (unchanged), off only on Vercel
 * preview/development targets. */
export async function getTurnstileConfig(): Promise<TurnstileConfig> {
  const c = await getCredentials();
  const siteKey = c.turnstileSiteKey ?? null;
  const secretKey = c.turnstileSecretKey ?? null;
  const productionTarget = process.env.VERCEL_ENV ? process.env.VERCEL_ENV === "production" : true;
  return { siteKey, secretKey, configured: productionTarget && Boolean(siteKey && secretKey) };
}

export async function isTurnstileConfigured(): Promise<boolean> {
  return (await getTurnstileConfig()).configured;
}
