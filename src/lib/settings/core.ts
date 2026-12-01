/**
 * settings/core.ts — the ONLY module that may touch the settings DB row or the
 * per-instance module cache. Everything here that reads/writes the `credentials`
 * jsonb row lives behind these primitives (getCredentials / readStored /
 * mergeCredentials / saveCredentials / setPluginEnabled). Domain accessor modules
 * import from here; they never touch the row or cache themselves.
 *
 * The four load-bearing invariants live in these functions VERBATIM:
 *  1. per-key writes use a DB-level atomic jsonb merge (never read-modify-write),
 *  2. nested objects are written whole under one top-level key,
 *  3. `cache = null` after every write,
 *  4. empty-string clears the field.
 */
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import type { RoleAccessOverrides, McpRoleAccess } from "@/lib/roles";

/**
 * Credentials are stored in the local PGlite DB (editable from the Settings UI)
 * and fall back to environment variables. The DB lives in `.pgdata` (gitignored)
 * on your machine — same trust level as `.env.local`.
 */
export interface Credentials {
  wooStoreUrl?: string;
  wooConsumerKey?: string;
  wooConsumerSecret?: string;
  /** Medusa v2 Admin API — the second supported store source. One store
   * connects at a time (charter), so these sit beside the Woo fields rather
   * than under a source selector. */
  medusaStoreUrl?: string;
  medusaApiKey?: string;
  omnisendApiKey?: string;
  omnisendReadonlyApiKey?: string;
  /** Master safety switch: when false (default), the app reads Omnisend but NEVER writes (pushes). */
  omnisendWriteEnabled?: boolean;
  /** Master safety switch for store writes (ADR 0026): when false (default), the app
   * NEVER creates orders in WooCommerce even with a paired, capable plugin. Opt-in only. */
  wpWriteEnabled?: boolean;
  /** Developer/simulation mode (super-admin global): when true, EVERY outbound send —
   * SMS, WhatsApp, Telegram, email, web push, and voice calls — is simulated. Nothing
   * actually leaves the app; sends still log so the app behaves normally for testing. */
  simulationMode?: boolean;
  /** Workspace two-factor policy (super-admin global): "off" disables 2FA entirely
   * (enrolled users are not challenged), "optional" (default) lets each user opt in,
   * "required" forces every user to enrol before they can use the app. */
  mfaPolicy?: "off" | "optional" | "required";
  /** Per-role nav-section visibility overrides (Super Admin → Roles). Merges over
   * DEFAULT_ROLE_ACCESS; only differences from the defaults are stored. */
  roleAccess?: RoleAccessOverrides;
  /** Per-role "may use the MCP server via a personal key" overrides (Super Admin
   * → Roles). Merges over DEFAULT_MCP_ACCESS; the workspace MCP key is separate. */
  mcpRoleAccess?: McpRoleAccess;
  /** Cloudflare Turnstile — bot protection (CAPTCHA) on the staff login form.
   * BOTH keys are required for it to activate; absent (or only one set), the
   * login form is unaffected and sign-in works exactly as before (graceful-off). */
  turnstileSiteKey?: string; // publishable — rendered in the login page HTML
  turnstileSecretKey?: string; // server-side siteverify secret
  /** Months of order history the full sync pulls (0 = all). Overrides SYNC_HISTORY_MONTHS; default 24. */
  syncHistoryMonths?: number;
  /** Revenue attribution window: orders within N days of an email click count for that email (1–30; default 5). */
  attributionWindowDays?: number;
  anthropicApiKey?: string;
  aiSummaryModel?: string;
  /** Custom instructions ("trainer") injected into AI summary + agent system prompts. */
  aiInstructions?: string;
  /** Sampling temperature for AI generation (0–1, stored as string). */
  aiTemperature?: string;
  /** Which AI backend powers summaries: "anthropic" (direct key) or "vercel" (AI Gateway). */
  aiProvider?: string;
  /** Optional Vercel AI Gateway key for local/non-Vercel use (on Vercel, OIDC is used automatically). */
  aiGatewayApiKey?: string;
  // --- Client messaging channels (outbound) ---
  twilioAccountSid?: string;
  twilioAuthToken?: string;
  twilioSmsFrom?: string; // e.g. +447700900123
  twilioWhatsappFrom?: string; // e.g. whatsapp:+447700900123
  twilioMessagingServiceSid?: string; // optional MGxx…; used instead of a From number when set
  twilioVoiceFrom?: string; // caller ID for outbound calls (Calls plugin); falls back to twilioSmsFrom
  // Browser softphone (Voice SDK): access tokens are minted from an API Key (not
  // the auth token), scoped to a TwiML App. Softphone stays off until all three set.
  twilioApiKeySid?: string; // "SK…" API Key SID
  twilioApiKeySecret?: string; // API Key secret
  twilioTwimlAppSid?: string; // "AP…" TwiML App SID (Voice URL → /api/webhooks/voice/softphone)
  // --- Voice / calls options (Settings → Twilio) ---
  twilioCallMode?: "bridge" | "softphone"; // softphone is Phase 2 (not built yet)
  voiceRecording?: boolean; // record calls (default true)
  voiceRecordingNotice?: string; // spoken "this call is recorded" notice
  voiceRingTimeout?: number; // seconds to ring the operator before giving up (default 25)
  voiceAmd?: boolean; // answering-machine detection (default false)
  voiceTranscription?: boolean; // transcribe recordings (default true)
  voiceAiInsights?: boolean; // AI summary / action items / follow-up (default true)
  voiceVerifySignature?: boolean; // verify Twilio's X-Twilio-Signature on voice webhooks (default false)
  // --- Inbound master switches (Settings → Twilio). Default ON; when off, the
  // corresponding Twilio webhook ignores/rejects inbound so nothing enters the CRM. ---
  twilioEnabled?: boolean; // master on/off for the whole Twilio connector (default true)
  twilioInboundCallsEnabled?: boolean; // accept incoming voice calls (default true)
  twilioInboundSmsEnabled?: boolean; // accept incoming SMS (default true)
  // Apply an inbound STOP/START to the CRM's own consent (the "Do not contact"
  // tag canContact reads), so a running automation/campaign stops too. Default
  // TRUE. Turning it off does NOT make you free to keep texting: Twilio's own
  // Advanced Opt-Out still blocks the message at the carrier, so the customer
  // stops hearing from you while the CRM keeps believing it may send. Only turn
  // it off if consent is being mastered somewhere else. (default true)
  twilioInboundConsentKeywords?: boolean;
  telegramBotToken?: string;
  telegramChatId?: string; // the channel/chat to broadcast to (e.g. @roveki_updates or -100123…)
  /** Publishable site key for the embeddable live-chat widget (not secret — appears in the page). */
  chatWidgetKey?: string;
  /** Live-chat widget appearance/behaviour (all publishable — they ship in the page). */
  chatGreeting?: string; // header text, e.g. "Chat with us"
  chatAccentColor?: string; // hex accent for the launcher + header, e.g. #2563eb
  chatLauncherText?: string; // optional label beside the bubble, e.g. "Questions?"
  chatRequireEmail?: string; // "true" → the pre-chat email field is required
  chatShowOnMobile?: string; // "false" → hide the widget on small screens
  /** IMAP inbox (e.g. iCloud) for receiving email into the unified inbox. */
  imapHost?: string; // e.g. imap.mail.me.com
  imapPort?: string; // e.g. 993
  imapUser?: string; // mailbox login
  imapPassword?: string; // app-specific password (iCloud)
  imapSecure?: string; // "true" | "false"
  /** Shared company inbox connected via Google OAuth (one-click, no app password).
   * When set, the shared IMAP/SMTP paths authenticate with XOAUTH2 using this
   * account's refresh token instead of imapPassword/smtpPassword. Kept separate
   * from per-user Google (gcal_accounts) so it never clobbers an admin's personal
   * Google connection. The token is stored encrypted (lib/crypto). */
  imapGoogleEmail?: string; // e.g. info@company.com
  imapGoogleToken?: string; // encrypted OAuth refresh token
  /** Shared-inbox poller UID watermark (see lib/messaging/imap-watermark.ts) —
   * stored as strings; written via mergeCredentials so it can never clobber
   * sibling keys. */
  imapSharedLastUid?: string;
  imapSharedUidValidity?: string;
  /** SMTP for SENDING email (e.g. Gmail: smtp.gmail.com:465). Same mailbox as
   * IMAP for a full 2-way Gmail channel; falls back to Resend when unset. */
  smtpHost?: string; // e.g. smtp.gmail.com
  smtpPort?: string; // e.g. 465 (secure) or 587 (STARTTLS)
  smtpUser?: string; // mailbox login (the Gmail address)
  smtpPassword?: string; // Gmail App Password (needs 2-Step Verification)
  smtpSecure?: string; // "true" (465, implicit TLS) | "false" (587, STARTTLS)
  smtpFrom?: string; // From header, e.g. "Roveki CRM <hello@company.com>"; defaults to smtpUser
  /** Resend (bulk/transactional email API) — powers task digests and mass sends.
   * DB values take precedence; RESEND_API_KEY / NOTIFY_FROM env vars remain a fallback. */
  resendApiKey?: string; // re_…
  resendFrom?: string; // e.g. "Roveki CRM <crm@yourdomain.com>" — domain must be verified in Resend
  /** Shared secret embedded in inbound webhook URLs (Twilio/Telegram) to authorize them. */
  inboundWebhookSecret?: string;
  /** Bearer token authorizing external MCP clients to use the CRM's MCP server. */
  mcpApiKey?: string;
  /** When true, the MCP server refuses its write tools (create note/task/tag) so
   * external AI clients can read the CRM but never mutate it. Admin-controlled. */
  mcpReadOnly?: boolean;
  /** Last check-in the installed WordPress plugin reported (via its health ping) —
   * shown on the WordPress connector so you can see the plugin↔CRM link is alive. */
  wordpressStatus?: {
    lastSeenAt: string;
    siteUrl?: string;
    pluginVersion?: string;
    wpVersion?: string;
    wooActive?: boolean;
  };
  /**
   * Last check-in whose body was HMAC-signed with the paired secret — one that
   * PROVED it came from the paired store rather than from any holder of the
   * publishable site key. The store-write gate reads ONLY these fields;
   * `wordpressStatus` above is display-only for the connector card.
   *
   * They are TOP-LEVEL keys, not nested inside wordpressStatus, and that is
   * deliberate: `mergeCredentials` merges shallowly, so writing a nested object
   * means rewriting it whole from a (cached, possibly stale) read. An unsigned
   * ping doing that would carry a stale verified block forward — or drop it
   * entirely — and so disarm the write channel, which is precisely what only a
   * signed check-in is supposed to be able to do. As separate keys, an unsigned
   * ping never names them and therefore cannot touch them.
   */
  wordpressVerifiedAt?: string;
  wordpressVerifiedPluginVersion?: string;
  wordpressVerifiedWooActive?: boolean;
  /** HMAC signing secret for authenticated push from the WordPress plugin
   * (order/registration events → /api/ingest/woo/event). Provisioned once on the
   * plugin's first health handshake (trust-on-first-use) and stored in a WP option
   * there — never shipped inside the downloadable plugin zip. Clear it to force
   * re-pairing / rotation. */
  wordpressPushSecret?: string;
  /** ISO timestamp: the pairing window is OPEN until this moment. The push secret
   * is only minted/handed to a health handshake while a window is open (admin
   * clicks "Pair plugin"), so a public-site-key holder can't grab the write secret
   * outside a short, admin-chosen window (ADR 0026 hardening). */
  wordpressPairingUntil?: string;
  /** Which site URL claimed the push secret, and when. Shown on the connector card
   * so an admin can confirm the pairing completed from THEIR store — the one check
   * a trust-on-first-use handshake can't make for itself. */
  wordpressPairedFrom?: string;
  /** The claimant's IP — unlike `wordpressPairedFrom` (which the caller asserts
   * about itself, and can therefore forge) this is observed, so it is the half of
   * the record an admin can actually check. */
  wordpressPairedIp?: string;
  wordpressPairedAt?: string;
  /** When true, /api/track refuses events without a valid plugin-signed token
   * (window.__rovekiTrack — an hourly HMAC over the push secret). Default off
   * so sites on an older plugin version keep tracking; turn on once the store's
   * plugin is ≥ 1.7.1 to stop third-party event spoofing. Admin-controlled. */
  trackRequireSignature?: boolean;
  /** Last backup restore self-test (weekly cron + on-demand): proves the latest
   * chain downloads, decrypts, parses and matches its manifests — restorability
   * verified, not assumed. Shown on Super Admin → Backups. */
  backupSelfTest?: {
    ok: boolean;
    at: string;
    runsChecked: number;
    tables: number;
    rows: number;
    problems: { run: number; table: string; problem: string }[];
    error?: string;
  };
  /** White-label base URL (origin only) — when set, storefront scripts, the plugin
   * download and tracking use this instead of the default app domain. */
  whiteLabelDomain?: string;
  // --- White-label branding (Super Admin → White-label) ---
  /** Product name shown in the sidebar, login screen and browser tab (replaces "Roveki CRM"). */
  brandName?: string;
  /** Logo image (data-URL or URL, capped) — sidebar header + login screen. In light
   * mode when a dark variant is set; otherwise used for both themes. */
  brandLogo?: string;
  /** Optional dark-mode logo variant — shown in the sidebar/login when the app is in
   * dark theme (a light-on-dark logo). Falls back to brandLogo when unset. */
  brandLogoDark?: string;
  /** Tagline shown under the logo in the sidebar (replaces "Customer 360 CRM"). */
  brandTagline?: string;
  /** Favicon image (data-URL or URL, capped) — browser tab. */
  brandFavicon?: string;
  /** Accent colour (hex) — overrides the default primary across the app. */
  brandColor?: string;
  // --- Web Push (VAPID) ---
  /** Public VAPID key (not secret — appears in the website push snippet). */
  vapidPublicKey?: string;
  /** Private VAPID key (secret — signs outgoing push messages). */
  vapidPrivateKey?: string;
  /** VAPID subject — a mailto: or https: contact URL required by the Web Push spec. */
  vapidSubject?: string;
  // --- Payments (Stripe plugin) ---
  /** Stripe secret key (sk_test_… / sk_live_…) — enables /invoices to bill via Stripe. */
  stripeSecretKey?: string;
  /** Stripe webhook signing secret (whsec_…) — verifies inbound Stripe events. */
  stripeWebhookSecret?: string;
  // --- Payments (Super Payments plugin) ---
  /** Super Payments secret key (sk_test_… / sk_prod_…) — server-side only. */
  superSecretKey?: string;
  /** Super Payments Brand ID (UUID) — required to create payment links. */
  superBrandId?: string;
  /** Super Payments webhook Confirmation ID (PWH_…) — verifies inbound events. */
  superWebhookSecret?: string;
  // --- Lead Finder plugin ---
  /** Google Maps Platform API key with Places API (New) enabled — powers business search. */
  googleMapsApiKey?: string;
  /** Hunter.io API key — optional email enrichment (domain search). */
  hunterApiKey?: string;
  /** Companies House API key — optional free UK company enrichment. */
  companiesHouseApiKey?: string;
  // --- Backups (Google Drive) ---
  /** Google service-account key JSON (whole file contents) — signs Drive API requests. */
  googleServiceAccountJson?: string;
  /** Drive folder ID backups are written to (share the folder with the service-account email). */
  googleDriveFolderId?: string;
  /** GA4 property ID (numeric) — the service account needs Viewer on the property. */
  ga4PropertyId?: string;
  // --- Google Calendar (per-user OAuth two-way sync) ---
  /** OAuth client ID from the Google Cloud OAuth app (app-level; users then connect their own account). */
  googleClientId?: string;
  /** OAuth client secret for the same Google Cloud OAuth app. */
  googleClientSecret?: string;
  /** ISO time the OAuth client id/secret last verified against Google's token
   * endpoint (or a user connected successfully). Set = configured AND working —
   * the per-user "Connect Google" only appears once this is present. */
  googleOAuthVerifiedAt?: string;
  /** Per-plugin on/off state (pluginId → enabled). Non-core features are plugins. */
  plugins?: Record<string, boolean>;
  /** Admin-entered monthly cost estimates per external service (serviceId → GBP/month)
   * for the Super Admin → Server & app cost attribution panel. Estimates, not bills —
   * most providers expose no billing API this app can read. */
  serviceCosts?: Record<string, number>;
  /** The shop's delivery rules in the owner's own words, used to SUGGEST a
   * delivery charge on a draft order. Advisory only — see getShippingPolicy. */
  shippingPolicy?: string;
  /** Whether the quote editor may ask the store to price delivery for a real
   * address. **Absent means ON** — unlike the write switches, this only asks a
   * question. See isStoreShippingQuotesEnabled for why the default differs. */
  storeShippingQuotesEnabled?: boolean;
  /** Dynamic newsletters plugin: how to build a book's shop page from its
   * handle (Medusa has no permalink), e.g. https://shop.example.com/products/{handle}. */
  dnShopLinkPattern?: string;
  /** Dynamic newsletters plugin: categories the best-seller fallback may fill
   * empty slots from. Empty = every published product. */
  dnFillCategoryIds?: number[];
}

/** The string-valued credential fields editable via saveCredentials (excludes boolean flags). */
type StringCredentialKey =
  | "wooStoreUrl"
  | "wooConsumerKey"
  | "wooConsumerSecret"
  | "medusaStoreUrl"
  | "medusaApiKey"
  | "omnisendApiKey"
  | "omnisendReadonlyApiKey"
  | "anthropicApiKey"
  | "aiSummaryModel"
  | "aiInstructions"
  | "aiTemperature"
  | "aiProvider"
  | "aiGatewayApiKey"
  | "twilioAccountSid"
  | "twilioAuthToken"
  | "twilioSmsFrom"
  | "twilioWhatsappFrom"
  | "twilioMessagingServiceSid"
  | "twilioVoiceFrom"
  | "twilioApiKeySid"
  | "twilioApiKeySecret"
  | "twilioTwimlAppSid"
  | "telegramBotToken"
  | "telegramChatId"
  | "chatWidgetKey"
  | "chatGreeting"
  | "chatAccentColor"
  | "chatLauncherText"
  | "chatRequireEmail"
  | "chatShowOnMobile"
  | "imapHost"
  | "imapPort"
  | "imapUser"
  | "imapPassword"
  | "imapSecure"
  | "imapGoogleEmail"
  | "imapGoogleToken"
  | "smtpHost"
  | "smtpPort"
  | "smtpUser"
  | "smtpPassword"
  | "smtpSecure"
  | "smtpFrom"
  | "resendApiKey"
  | "resendFrom"
  | "inboundWebhookSecret"
  | "mcpApiKey"
  | "wordpressPushSecret"
  | "vapidPublicKey"
  | "vapidPrivateKey"
  | "vapidSubject"
  | "stripeSecretKey"
  | "stripeWebhookSecret"
  | "superSecretKey"
  | "superBrandId"
  | "superWebhookSecret"
  | "googleMapsApiKey"
  | "hunterApiKey"
  | "companiesHouseApiKey"
  | "googleServiceAccountJson"
  | "googleClientId"
  | "googleClientSecret"
  | "googleDriveFolderId"
  | "turnstileSiteKey"
  | "turnstileSecretKey"
  | "ga4PropertyId";

const FIELDS: StringCredentialKey[] = [
  "wooStoreUrl",
  "wooConsumerKey",
  "wooConsumerSecret",
  "medusaStoreUrl",
  "medusaApiKey",
  "omnisendApiKey",
  "omnisendReadonlyApiKey",
  "anthropicApiKey",
  "aiSummaryModel",
  "aiInstructions",
  "aiTemperature",
  "aiProvider",
  "aiGatewayApiKey",
  "twilioAccountSid",
  "twilioAuthToken",
  "twilioSmsFrom",
  "twilioWhatsappFrom",
  "twilioMessagingServiceSid",
  "twilioVoiceFrom",
  "twilioApiKeySid",
  "twilioApiKeySecret",
  "twilioTwimlAppSid",
  "telegramBotToken",
  "telegramChatId",
  "chatWidgetKey",
  "chatGreeting",
  "chatAccentColor",
  "chatLauncherText",
  "chatRequireEmail",
  "chatShowOnMobile",
  "imapHost",
  "imapPort",
  "imapUser",
  "imapPassword",
  "imapSecure",
  "imapGoogleEmail",
  "imapGoogleToken",
  "smtpHost",
  "smtpPort",
  "smtpUser",
  "smtpPassword",
  "smtpSecure",
  "smtpFrom",
  "resendApiKey",
  "resendFrom",
  "inboundWebhookSecret",
  "mcpApiKey",
  "wordpressPushSecret",
  "vapidPublicKey",
  "vapidPrivateKey",
  "vapidSubject",
  "stripeSecretKey",
  "stripeWebhookSecret",
  "superSecretKey",
  "superBrandId",
  "superWebhookSecret",
  "googleMapsApiKey",
  "hunterApiKey",
  "companiesHouseApiKey",
  "googleServiceAccountJson",
  "googleDriveFolderId",
  "ga4PropertyId",
  "googleClientId",
  "googleClientSecret",
  "turnstileSiteKey",
  "turnstileSecretKey",
];

const KEY = "credentials";

export function clean(v: string | undefined | null): string | undefined {
  const t = v?.trim();
  return t && t.length ? t : undefined;
}
function normUrl(v: string | undefined | null): string | undefined {
  const c = clean(v);
  return c ? c.replace(/\/+$/, "") : undefined;
}

let cache: Credentials | null = null;
let cachedAt = 0;
// Bound cross-instance staleness: a warm serverless instance keeps its cache
// until recycled, so a key rotated/removed on another instance would otherwise
// linger. The writing instance still clears the cache immediately (cache = null).
const CACHE_TTL_MS = 60_000;

export async function readStored(): Promise<Credentials> {
  if (cache && Date.now() - cachedAt < CACHE_TTL_MS) return cache;
  const db = await getDb();
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  cache = (row?.value as Credentials) ?? {};
  cachedAt = Date.now();
  return cache;
}

/** Effective credentials: DB value wins, else environment variable. */
export async function getCredentials(): Promise<Credentials> {
  const s = await readStored();
  const omWrite = clean(s.omnisendApiKey) ?? clean(process.env.OMNISEND_API_KEY);
  return {
    wooStoreUrl: normUrl(s.wooStoreUrl) ?? normUrl(process.env.WOO_STORE_URL),
    wooConsumerKey: clean(s.wooConsumerKey) ?? clean(process.env.WOO_CONSUMER_KEY),
    wooConsumerSecret: clean(s.wooConsumerSecret) ?? clean(process.env.WOO_CONSUMER_SECRET),
    medusaStoreUrl: normUrl(s.medusaStoreUrl) ?? normUrl(process.env.MEDUSA_STORE_URL),
    medusaApiKey: clean(s.medusaApiKey) ?? clean(process.env.MEDUSA_API_KEY),
    omnisendApiKey: omWrite,
    omnisendReadonlyApiKey:
      clean(s.omnisendReadonlyApiKey) ?? clean(process.env.OMNISEND_READONLY_API_KEY) ?? omWrite,
    anthropicApiKey: clean(s.anthropicApiKey) ?? clean(process.env.ANTHROPIC_API_KEY),
    aiSummaryModel: clean(s.aiSummaryModel) ?? clean(process.env.AI_SUMMARY_MODEL),
    aiInstructions: clean(s.aiInstructions),
    aiTemperature: clean(s.aiTemperature),
    aiProvider: clean(s.aiProvider) ?? "anthropic",
    aiGatewayApiKey: clean(s.aiGatewayApiKey) ?? clean(process.env.AI_GATEWAY_API_KEY),
    twilioAccountSid: clean(s.twilioAccountSid) ?? clean(process.env.TWILIO_ACCOUNT_SID),
    twilioAuthToken: clean(s.twilioAuthToken) ?? clean(process.env.TWILIO_AUTH_TOKEN),
    twilioSmsFrom: clean(s.twilioSmsFrom) ?? clean(process.env.TWILIO_SMS_FROM),
    twilioWhatsappFrom: clean(s.twilioWhatsappFrom) ?? clean(process.env.TWILIO_WHATSAPP_FROM),
    twilioMessagingServiceSid: clean(s.twilioMessagingServiceSid) ?? clean(process.env.TWILIO_MESSAGING_SERVICE_SID),
    twilioVoiceFrom: clean(s.twilioVoiceFrom) ?? clean(process.env.TWILIO_VOICE_FROM),
    twilioApiKeySid: clean(s.twilioApiKeySid) ?? clean(process.env.TWILIO_API_KEY_SID),
    twilioApiKeySecret: clean(s.twilioApiKeySecret) ?? clean(process.env.TWILIO_API_KEY_SECRET),
    twilioTwimlAppSid: clean(s.twilioTwimlAppSid) ?? clean(process.env.TWILIO_TWIML_APP_SID),
    telegramBotToken: clean(s.telegramBotToken) ?? clean(process.env.TELEGRAM_BOT_TOKEN),
    telegramChatId: clean(s.telegramChatId) ?? clean(process.env.TELEGRAM_CHAT_ID),
    chatWidgetKey: clean(s.chatWidgetKey) ?? clean(process.env.CHAT_WIDGET_KEY),
    chatGreeting: clean(s.chatGreeting),
    chatAccentColor: clean(s.chatAccentColor),
    chatLauncherText: clean(s.chatLauncherText),
    chatRequireEmail: clean(s.chatRequireEmail),
    chatShowOnMobile: clean(s.chatShowOnMobile),
    imapHost: clean(s.imapHost) ?? clean(process.env.IMAP_HOST),
    imapPort: clean(s.imapPort) ?? clean(process.env.IMAP_PORT),
    imapUser: clean(s.imapUser) ?? clean(process.env.IMAP_USER),
    imapPassword: clean(s.imapPassword) ?? clean(process.env.IMAP_PASSWORD),
    imapSecure: clean(s.imapSecure) ?? clean(process.env.IMAP_SECURE),
    imapGoogleEmail: clean(s.imapGoogleEmail),
    imapGoogleToken: clean(s.imapGoogleToken),
    smtpHost: clean(s.smtpHost) ?? clean(process.env.SMTP_HOST),
    smtpPort: clean(s.smtpPort) ?? clean(process.env.SMTP_PORT),
    smtpUser: clean(s.smtpUser) ?? clean(process.env.SMTP_USER),
    smtpPassword: clean(s.smtpPassword) ?? clean(process.env.SMTP_PASSWORD),
    smtpSecure: clean(s.smtpSecure) ?? clean(process.env.SMTP_SECURE),
    smtpFrom: clean(s.smtpFrom) ?? clean(process.env.SMTP_FROM),
    resendApiKey: clean(s.resendApiKey) ?? clean(process.env.RESEND_API_KEY),
    resendFrom: clean(s.resendFrom) ?? clean(process.env.NOTIFY_FROM),
    inboundWebhookSecret: clean(s.inboundWebhookSecret) ?? clean(process.env.INBOUND_WEBHOOK_SECRET),
    mcpApiKey: clean(s.mcpApiKey) ?? clean(process.env.MCP_API_KEY),
    wordpressPushSecret: clean(s.wordpressPushSecret),
    wordpressPairingUntil: clean(s.wordpressPairingUntil),
    wordpressPairedFrom: clean(s.wordpressPairedFrom),
    wordpressPairedIp: clean(s.wordpressPairedIp),
    wordpressPairedAt: clean(s.wordpressPairedAt),
    wordpressVerifiedAt: clean(s.wordpressVerifiedAt),
    wordpressVerifiedPluginVersion: clean(s.wordpressVerifiedPluginVersion),
    wordpressVerifiedWooActive: s.wordpressVerifiedWooActive,
    vapidPublicKey: clean(s.vapidPublicKey) ?? clean(process.env.VAPID_PUBLIC_KEY),
    vapidPrivateKey: clean(s.vapidPrivateKey) ?? clean(process.env.VAPID_PRIVATE_KEY),
    vapidSubject: clean(s.vapidSubject) ?? clean(process.env.VAPID_SUBJECT),
    stripeSecretKey: clean(s.stripeSecretKey) ?? clean(process.env.STRIPE_SECRET_KEY),
    stripeWebhookSecret: clean(s.stripeWebhookSecret) ?? clean(process.env.STRIPE_WEBHOOK_SECRET),
    superSecretKey: clean(s.superSecretKey) ?? clean(process.env.SUPER_SECRET_KEY),
    superBrandId: clean(s.superBrandId) ?? clean(process.env.SUPER_BRAND_ID),
    superWebhookSecret: clean(s.superWebhookSecret) ?? clean(process.env.SUPER_WEBHOOK_SECRET),
    googleMapsApiKey: clean(s.googleMapsApiKey) ?? clean(process.env.GOOGLE_MAPS_API_KEY),
    hunterApiKey: clean(s.hunterApiKey) ?? clean(process.env.HUNTER_API_KEY),
    companiesHouseApiKey: clean(s.companiesHouseApiKey) ?? clean(process.env.COMPANIES_HOUSE_API_KEY),
    googleServiceAccountJson: clean(s.googleServiceAccountJson) ?? clean(process.env.GOOGLE_SERVICE_ACCOUNT_JSON),
    googleDriveFolderId: clean(s.googleDriveFolderId) ?? clean(process.env.GOOGLE_DRIVE_FOLDER_ID),
    ga4PropertyId: clean(s.ga4PropertyId) ?? clean(process.env.GA4_PROPERTY_ID),
    googleClientId: clean(s.googleClientId) ?? clean(process.env.GOOGLE_CLIENT_ID),
    googleClientSecret: clean(s.googleClientSecret) ?? clean(process.env.GOOGLE_CLIENT_SECRET),
    turnstileSiteKey: clean(s.turnstileSiteKey) ?? clean(process.env.TURNSTILE_SITE_KEY),
    turnstileSecretKey: clean(s.turnstileSecretKey) ?? clean(process.env.TURNSTILE_SECRET_KEY),
  };
}

/**
 * Atomically merge a partial patch into the credentials blob at the DATABASE
 * level: `value = (value || patch) - removeKeys`. Because it never reads the
 * whole blob into JS to rewrite it, two concurrent writers no longer clobber
 * each other's untouched fields (e.g. the WordPress health ping vs an admin
 * saving an API key) — each statement only sets/removes the keys it names.
 * Prefer this over read-modify-write for any single/top-level field change.
 */
export async function mergeCredentials(
  patch: Partial<Record<string, unknown>>,
  removeKeys: string[] = [],
): Promise<void> {
  const db = await getDb();
  const patchJson = JSON.stringify(patch ?? {});
  const value = removeKeys.length
    ? sql`(coalesce(${settings.value}, '{}'::jsonb) || ${patchJson}::jsonb) - ${sql.raw(`ARRAY[${removeKeys.map((k) => `'${k.replace(/'/g, "''")}'`).join(",")}]::text[]`)}`
    : sql`coalesce(${settings.value}, '{}'::jsonb) || ${patchJson}::jsonb`;
  await db
    .insert(settings)
    .values({ key: KEY, value: patch, updatedAt: new Date() })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  cache = null;
}

/**
 * Atomically claim the WordPress push secret. Writes ONLY if no secret is stored
 * AND the pairing window is still open, and closes the window in the same
 * statement. Returns true for the single caller that won.
 *
 * This has to be one conditional UPDATE, not check-then-write. Two handshakes can
 * overlap (the plugin's activation call and its 15-minute cron, or an attacker
 * polling during the window), and a read-then-write lets both pass the check and
 * both mint — leaving the plugin holding one secret and the CRM storing the
 * other. Post-hardening that is unrecoverable without a manual re-pair: every
 * signed check-in then fails verification, so the write channel can never arm
 * while the connector still reports "paired".
 */
export async function claimWordpressPushSecret(
  secret: string,
  paired: { from?: string; ip?: string },
): Promise<boolean> {
  const db = await getDb();
  const patch = JSON.stringify({
    wordpressPushSecret: secret,
    ...(paired.from ? { wordpressPairedFrom: paired.from.slice(0, 200) } : {}),
    ...(paired.ip ? { wordpressPairedIp: paired.ip.slice(0, 60) } : {}),
    wordpressPairedAt: new Date().toISOString(),
  });
  const rows = await db
    .update(settings)
    .set({
      value: sql`(coalesce(${settings.value}, '{}'::jsonb) || ${patch}::jsonb) - ARRAY['wordpressPairingUntil']::text[]`,
      updatedAt: new Date(),
    })
    .where(
      sql`${settings.key} = ${KEY}
          AND coalesce(${settings.value}->>'wordpressPushSecret', '') = ''
          AND (${settings.value}->>'wordpressPairingUntil') IS NOT NULL
          AND (${settings.value}->>'wordpressPairingUntil')::timestamptz > now()`,
    )
    .returning({ key: settings.key });
  cache = null;
  return rows.length > 0;
}

/** Persist credentials. Empty string clears a field; omitted fields are kept.
 * Uses an atomic jsonb merge so a concurrent setter can't drop the saved keys. */
export async function saveCredentials(input: Partial<Record<keyof Credentials, string>>): Promise<void> {
  const setPatch: Record<string, unknown> = {};
  const removeKeys: string[] = [];
  for (const k of FIELDS) {
    if (!(k in input)) continue;
    const raw = input[k];
    if (raw === "" || raw == null) {
      // jsonb keys are the camelCase property names verbatim (the blob stores
      // Credentials as-is), so clearing removes the key by its own name.
      removeKeys.push(k);
    } else {
      const v = clean(raw);
      if (v !== undefined) setPatch[k] = v;
    }
  }
  await mergeCredentials(setPatch, removeKeys);
}

/** Toggle a plugin on/off (persisted in the settings blob).
 *
 * Atomic nested merge, NOT a read-modify-write of the whole blob: rewriting the
 * blob from a (possibly stale, per-instance-cached) read can silently drop a secret
 * another instance wrote seconds earlier — see mergeCredentials. A plain
 * `mergeCredentials({plugins})` isn't enough either, because jsonb `||` is a SHALLOW
 * merge and would replace the entire plugins object, wiping every OTHER plugin's
 * flag. So merge into the existing `plugins` object in SQL. */
export async function setPluginEnabled(id: string, enabled: boolean): Promise<void> {
  const db = await getDb();
  const patch = JSON.stringify({ [id]: enabled });
  const value = sql`coalesce(${settings.value}, '{}'::jsonb) || jsonb_build_object('plugins', coalesce(${settings.value} -> 'plugins', '{}'::jsonb) || ${patch}::jsonb)`;
  await db
    .insert(settings)
    .values({ key: KEY, value: { plugins: { [id]: enabled } } as Credentials, updatedAt: new Date() })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  cache = null;
}
