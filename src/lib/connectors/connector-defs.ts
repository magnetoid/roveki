/** The connector definitions array — one entry per external service. Data only;
 * validators come from ./connector-validators, types from ./registry-types. */
import {
  getCredentials,
  getStripeConfig,
  getSuperConfig,
  getLeadFinderConfig,
  isWooConfigured,
  isMedusaConfigured,
  isOmnisendConfigured,
  isTwilioConfigured,
  isTelegramConfigured,
  isSmtpConfigured,
  isResendConfigured,
  isChatConfigured,
  isPushConfigured,
  isTurnstileConfigured,
  getWordpressStatus,
} from "@/lib/settings";
import { checkTurnstileSecret } from "@/lib/auth/turnstile";
import { validateWoo } from "@/lib/woo/client";
import { validateMedusa } from "@/lib/medusa/client";
import { validateOmnisend } from "@/lib/omnisend/client";
import { isGa4Configured, validateGa4 } from "@/lib/ga4/client";
import { validateTwilio, validateTelegram, validateResend } from "@/lib/messaging";
import { verifyStripeKey } from "@/lib/stripe/client";
import { verifySuperKey } from "@/lib/superpayments/client";
import { driveConfigured, testDrive } from "@/lib/backup/drive";
import type { ConnectorDef } from "./registry-types";
import { adapt, verifySmtp, verifyImap, testLeadFinder, verifyHunter } from "./connector-validators";

export const CONNECTORS: ConnectorDef[] = [
  {
    id: "woocommerce",
    name: "WooCommerce",
    store: true,
    category: "Data sources",
    description: "Read-only store connection — imports orders, customers and products into the CRM.",
    fields: [
      { key: "wooStoreUrl", label: "Store URL", type: "text", placeholder: "https://your-store.com", required: true },
      { key: "wooConsumerKey", label: "Consumer key", type: "password", placeholder: "ck_…", required: true },
      { key: "wooConsumerSecret", label: "Consumer secret", type: "password", placeholder: "cs_…", required: true },
    ],
    guide: {
      intro: "You need read-only REST API keys from your WooCommerce store.",
      steps: [
        "In WordPress admin, open WooCommerce → Settings → Advanced → REST API.",
        "Click Add key, set Permissions to Read (the CRM never writes to the store).",
        "Copy the Consumer key (ck_…) and Consumer secret (cs_…) into the fields here.",
        "Save, then Test — a full sync can be started from Settings → Connectors.",
      ],
      docsUrl: "https://woocommerce.com/document/woocommerce-rest-api/",
      docsLabel: "WooCommerce REST API docs",
    },
    configured: isWooConfigured,
    test: validateWoo,
    ingest: {
      // First: the store is the spine. Everything downstream — metrics,
      // segments, the Omnisend enrichment pass — keys off the customers this
      // import creates.
      order: 10,
      // The rebuild reads woo_orders. A half-written batch must not reach it.
      blocksRecompute: true,
      pull: async ({ type, trigger, budgetMs }) => {
        // Imported lazily so the Connectors settings page and /api/connectors
        // don't drag the whole sync engine in just to render a card.
        const { runSync, syncContacts } = await import("@/lib/woo/sync");
        const r = await runSync({ type, trigger, budgetMs });
        // A FULL refresh also re-pulls billing → customer_contact for the whole
        // window, so contact details/addresses populate for newly-imported
        // history. Second Woo pass (heavy), so full only — never the cron tick.
        if (type === "full" && r.status === "success") await syncContacts();
        return { status: r.status === "success" ? "success" : "error", detail: r.status };
      },
    },
  },
  {
    id: "medusa",
    name: "Medusa",
    store: true,
    category: "Data sources",
    description:
      "Read-only Medusa v2 store connection — imports orders, customers and products into the CRM. An ALTERNATIVE to WooCommerce: connect one store, not both.",
    fields: [
      { key: "medusaStoreUrl", label: "Store URL", type: "text", placeholder: "https://admin.your-store.com", required: true },
      {
        key: "medusaApiKey",
        label: "Secret API key",
        type: "password",
        placeholder: "sk_…",
        help: "An Admin API key. The CRM only ever reads — it has no write path to your store.",
        required: true,
      },
    ],
    guide: {
      intro: "You need a secret API key from your Medusa admin.",
      steps: [
        "In the Medusa admin, open Settings → Secret API keys.",
        "Create a key and give it a name you will recognise, such as \"Roveki CRM\".",
        "Copy the key and paste it here with your store's admin URL (the host serving /admin).",
        "Save, then Test — a full import can be started from Settings → Connectors.",
      ],
      docsUrl: "https://docs.medusajs.com/api/admin",
      docsLabel: "Medusa Admin API docs",
    },
    configured: isMedusaConfigured,
    test: validateMedusa,
    ingest: {
      // Same slot as WooCommerce, because it plays the same part: the store is
      // the spine and everything downstream keys off the customers it creates.
      // Only one of the two is ever configured, so they never contend.
      order: 10,
      // The rebuild reads woo_orders, which this writes. A half-written batch
      // must not reach it.
      blocksRecompute: true,
      pull: async ({ type, trigger, budgetMs }) => {
        // Imported lazily so the Connectors settings page and /api/connectors
        // don't drag the sync engine in just to render a card.
        const { runSync } = await import("@/lib/medusa/sync");
        const r = await runSync({ type, trigger, budgetMs });
        return { status: r.status === "success" ? "success" : "error", detail: r.error ?? r.status };
      },
    },
  },
  {
    id: "omnisend",
    name: "Omnisend",
    category: "Data sources",
    description: "Email-marketing platform. Read-only by default; writes (tags/segments) need the master switch.",
    fields: [
      { key: "omnisendApiKey", label: "API key", type: "password", required: true },
      {
        key: "omnisendReadonlyApiKey",
        label: "Read-only API key",
        type: "password",
        help: "Optional separate key used for safe reads; the write key is reused when empty.",
      },
    ],
    guide: {
      intro: "You need an Omnisend API key.",
      steps: [
        "In Omnisend, open Store settings → Integrations & API → API keys.",
        "Create a key and paste it here. Optionally create a second key for reads only.",
        "Writes stay OFF until you flip 'Enable write' below — pushes never touch subscriber consent.",
      ],
      docsUrl: "https://api-docs.omnisend.com/",
      docsLabel: "Omnisend API docs",
    },
    configured: isOmnisendConfigured,
    test: validateOmnisend,
    ingest: {
      // After the store, so `enrichFromOmnisend` — which by contract only
      // updates emails that match an EXISTING customer — has customers to match
      // against. It still runs when there is no store at all: importing
      // subscribers is the half that does not need one.
      order: 20,
      // An Omnisend outage must never block the rebuild; it does not write the
      // tables the rebuild reads.
      blocksRecompute: false,
      pull: async ({ trigger }) => {
        const { runOmnisendPull, isOmnisendPullRunning } = await import("@/lib/omnisend/pull");
        // A manual admin pull may already be in flight; two concurrent pulls
        // double the API load for the same result.
        if (isOmnisendPullRunning()) return { status: "skipped", detail: "a pull is already running" };
        const r = await runOmnisendPull({ trigger });
        return r.errors.length
          ? { status: "error", detail: r.errors.join("; ") }
          : { status: "success" };
      },
    },
  },
  {
    id: "ga4",
    name: "Google Analytics 4",
    category: "Data sources",
    description:
      "Read-only GA4 traffic data — sessions, acquisition channels and landing pages enrich the Website analytics page.",
    fields: [
      {
        key: "googleServiceAccountJson",
        label: "Service-account key JSON",
        type: "password",
        placeholder: '{"type":"service_account", …}',
        required: true,
        help: "Shared with Drive backups — one Google service account covers both.",
      },
      {
        key: "ga4PropertyId",
        label: "GA4 property ID",
        type: "text",
        placeholder: "123456789",
        required: true,
        help: "Numeric ID from GA4 → Admin → Property settings (not the G-XXXX measurement ID).",
      },
    ],
    guide: {
      intro:
        "The CRM reads GA4 through a Google service account — the same one used for Drive backups if you set that up already.",
      steps: [
        "Google Cloud Console → your project → enable the 'Google Analytics Data API'.",
        "Reuse the existing service account (or create one) and paste its JSON key here.",
        "In GA4: Admin → Property access management → add the service-account email as Viewer.",
        "Copy the numeric property ID (Admin → Property settings) into the field above, then Test.",
        "Traffic, channels and landing pages appear on Analytics → Website automatically.",
      ],
      docsUrl: "https://developers.google.com/analytics/devguides/reporting/data/v1",
      docsLabel: "GA4 Data API docs",
    },
    configured: isGa4Configured,
    test: validateGa4,
  },
  {
    id: "twilio",
    name: "Twilio (SMS & WhatsApp)",
    category: "Channels",
    description: "Sends SMS and WhatsApp messages to customers from the Inbox and automations.",
    fields: [
      { key: "twilioAccountSid", label: "Account SID", type: "password", placeholder: "AC…", required: true },
      { key: "twilioAuthToken", label: "Auth token", type: "password", required: true },
      { key: "twilioSmsFrom", label: "SMS from number", type: "text", placeholder: "+447700900123" },
      { key: "twilioWhatsappFrom", label: "WhatsApp from", type: "text", placeholder: "whatsapp:+447700900123" },
      {
        key: "twilioMessagingServiceSid",
        label: "Messaging Service SID",
        type: "text",
        placeholder: "MG…",
        help: "Optional — used instead of a From number when set.",
      },
      {
        key: "twilioVoiceFrom",
        label: "Voice caller ID",
        type: "text",
        placeholder: "+447700900123",
        help: "Optional — caller ID for the Calls plugin; falls back to the SMS number.",
      },
      {
        key: "inboundWebhookSecret",
        label: "Inbound webhook secret",
        // Masked like every other secret (••••last4) — it gates Telegram + voice
        // webhooks. The ready-to-paste webhook URL (in resources) still shows it.
        type: "password",
        help: "Shared secret embedded in the webhook URLs below (any hard-to-guess string). Also gates Telegram + voice webhooks.",
      },
    ],
    guide: {
      intro: "You need a Twilio account with a phone number (or WhatsApp sender).",
      steps: [
        "In the Twilio Console home, copy the Account SID and Auth token.",
        "Buy/verify a number under Phone Numbers, or set up a WhatsApp sender.",
        "Enter the number in E.164 format (+44…). At least one sender is required.",
        "For inbound replies, set an Inbound webhook secret here, then paste the webhook URL below into the number's 'A message comes in' setting.",
      ],
      docsUrl: "https://www.twilio.com/console",
      docsLabel: "Twilio Console",
    },
    configured: isTwilioConfigured,
    test: validateTwilio,
  },
  {
    id: "telegram",
    name: "Telegram",
    category: "Channels",
    description: "Broadcasts updates to a Telegram channel and receives replies into the Inbox.",
    fields: [
      { key: "telegramBotToken", label: "Bot token", type: "password", required: true },
      {
        key: "telegramChatId",
        label: "Chat / channel ID",
        type: "text",
        placeholder: "@your_channel or -100123…",
        required: true,
      },
    ],
    guide: {
      intro: "You need a Telegram bot and a channel it can post to.",
      steps: [
        "Message @BotFather on Telegram, send /newbot and copy the token.",
        "Add the bot to your channel as an admin who can post.",
        "Use the channel @handle (public) or its -100… ID (private) as the chat ID.",
      ],
      docsUrl: "https://core.telegram.org/bots#botfather",
      docsLabel: "BotFather guide",
    },
    configured: isTelegramConfigured,
    test: validateTelegram,
  },
  {
    id: "smtp",
    name: "Email sending (SMTP)",
    category: "Channels",
    description: "Sends CRM email from your company mailbox (e.g. Gmail). Preferred over Resend when set.",
    fields: [
      { key: "smtpHost", label: "SMTP host", type: "text", placeholder: "smtp.gmail.com", required: true },
      { key: "smtpPort", label: "Port", type: "text", placeholder: "465" },
      { key: "smtpUser", label: "Username", type: "text", placeholder: "you@company.com", required: true },
      { key: "smtpPassword", label: "Password / app password", type: "password", required: true },
      { key: "smtpFrom", label: "From header", type: "text", placeholder: "Roveki CRM <you@company.com>" },
    ],
    guide: {
      intro: "For Gmail / Google Workspace you need an App Password (not your normal password).",
      steps: [
        "Turn on 2-Step Verification for the mailbox (Google Account → Security).",
        "Create an App Password (Security → 2-Step Verification → App passwords) and use it here.",
        "Host smtp.gmail.com, port 465. Other providers: use their SMTP host/port.",
        "Test signs in without sending; 'Send test email' below sends a real message to your own address.",
      ],
      docsUrl: "https://support.google.com/accounts/answer/185833",
      docsLabel: "Google App Passwords",
    },
    configured: isSmtpConfigured,
    test: verifySmtp,
  },
  {
    id: "imap",
    name: "Email inbox (IMAP)",
    category: "Channels",
    description: "Receives email from your company mailbox into the unified Inbox.",
    fields: [
      { key: "imapHost", label: "IMAP host", type: "text", placeholder: "imap.gmail.com", required: true },
      { key: "imapPort", label: "Port", type: "text", placeholder: "993" },
      { key: "imapUser", label: "Username", type: "text", placeholder: "you@company.com", required: true },
      { key: "imapPassword", label: "Password / app password", type: "password", required: true },
    ],
    guide: {
      intro: "Usually the same mailbox + app password as SMTP, for a full 2-way email channel.",
      steps: [
        "Gmail: host imap.gmail.com, port 993, and the same App Password as SMTP.",
        "Make sure IMAP is enabled (Gmail → Settings → Forwarding and POP/IMAP).",
        "New mail is pulled on the cron tick and appears in the Inbox, matched to customers by sender.",
      ],
    },
    configured: async () => {
      const c = await getCredentials();
      // Connected either via one-click Google (OAuth) or manual host/user/password.
      if (c.imapGoogleEmail && c.imapGoogleToken) return true;
      return Boolean(c.imapHost && c.imapUser && c.imapPassword);
    },
    test: verifyImap,
  },
  {
    id: "resend",
    name: "Resend (bulk email)",
    category: "Channels",
    description:
      "Bulk & transactional email via the Resend API — task digests, automations and mass sends. Personal replies still go from your SMTP mailbox.",
    fields: [
      { key: "resendApiKey", label: "API key", type: "password", placeholder: "re_…", required: true },
      {
        key: "resendFrom",
        label: "From address",
        type: "text",
        placeholder: "Roveki CRM <crm@yourdomain.com>",
        help: "The domain must be verified in Resend or sends are rejected.",
        required: true,
      },
    ],
    guide: {
      intro: "Resend is an email API built for reliable bulk sending — no mailbox rate limits.",
      steps: [
        "Create an API key at resend.com → API Keys and paste it here.",
        "Add and verify your sending domain (Resend → Domains → DNS records).",
        "Set the From address on that verified domain — Test checks both the key and the domain.",
        "One-to-one replies still prefer your SMTP mailbox; Resend handles digests and bulk.",
      ],
      docsUrl: "https://resend.com/docs/introduction",
      docsLabel: "Resend docs",
    },
    configured: isResendConfigured,
    test: validateResend,
  },
  {
    id: "livechat",
    name: "Live chat widget",
    category: "Channels",
    description: "Embeddable website chat; conversations land in the Inbox and link to customers.",
    fields: [
      {
        key: "chatWidgetKey",
        label: "Site key",
        type: "text",
        help: "Publishable — appears in your website's HTML. Any hard-to-guess string works.",
        required: true,
      },
    ],
    guide: {
      intro: "The widget just needs a publishable site key, then a snippet on your website.",
      steps: [
        "Set any hard-to-guess site key here (e.g. from `openssl rand -hex 12`) and Connect.",
        "Copy the embed snippet below and paste it on your website before </body>.",
        "Chats appear in Conversations; visitors who give an email are linked to their customer record.",
      ],
    },
    configured: isChatConfigured,
    test: null,
  },
  {
    id: "webpush",
    name: "Web Push",
    category: "Channels",
    description: "Browser push notifications captured from the website snippet, with broadcasts to customers.",
    fields: [
      { key: "vapidPublicKey", label: "VAPID public key", type: "text", required: true },
      { key: "vapidPrivateKey", label: "VAPID private key", type: "password", required: true },
      { key: "vapidSubject", label: "Subject", type: "text", placeholder: "mailto:you@company.com" },
    ],
    guide: {
      intro: "Web Push signs messages with a VAPID key pair.",
      steps: [
        "Easiest: open Settings → Web Push and click Generate keys — it fills these for you.",
        "Or generate elsewhere (npx web-push generate-vapid-keys) and paste the pair here.",
        "Subject is a mailto: or https: contact URL required by the Web Push spec.",
      ],
    },
    configured: isPushConfigured,
    test: null,
  },
  {
    id: "wordpress",
    name: "WordPress plugin",
    store: true,
    category: "Website",
    description:
      "Generate a WordPress plugin that keeps this CRM in sync with your store — order/product webhooks + a 15-minute incremental REST sync — plus on-site tracking, live chat and web push. Pre-configured to this CRM.",
    fields: [],
    guide: {
      intro:
        "One click generates a ready-to-install plugin, wired to your publishable site key. No coding — install it like any WordPress plugin.",
      steps: [
        "Set your site key first via the Live chat connector (it's the publishable key the plugin uses).",
        "Click Download plugin below to get roveki-connector.zip.",
        "In WordPress: Plugins → Add New → Upload Plugin → choose the .zip → Install → Activate.",
        "Under Settings → Roveki CRM on the site, toggle each mechanism on/off: Data sync (Webhooks, Incremental REST sync) and On-site scripts (Tracking, Live chat, Web push).",
        "The CRM only ever reads your store back over the WooCommerce REST API — it never writes to it.",
      ],
    },
    configured: isChatConfigured,
    // "Test connection" reports the plugin's last check-in to the CRM (the plugin
    // pings /api/connectors/wordpress/health from its settings page). The CRM can't
    // reach into the site, so a healthy link means "the plugin called home recently".
    test: async () => {
      const status = await getWordpressStatus();
      if (!status?.lastSeenAt) {
        return {
          ok: false,
          latencyMs: 0,
          message: "No plugin check-in yet — install & activate the plugin, then open its Settings → Roveki CRM page once.",
        };
      }
      const ageMs = Date.now() - new Date(status.lastSeenAt).getTime();
      const mins = Math.max(0, Math.round(ageMs / 60000));
      const rel = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
      const where = [status.pluginVersion ? `v${status.pluginVersion}` : null, status.siteUrl].filter(Boolean).join(" · ");
      const ok = ageMs < 20 * 60_000;
      return {
        ok,
        latencyMs: 0,
        message: ok
          ? `Plugin connected — last check-in ${rel}${where ? ` (${where})` : ""}.`
          : `Plugin last checked in ${rel}${where ? ` (${where})` : ""} — it may be offline or the site key changed.`,
      };
    },
  },
  {
    id: "stripe",
    name: "Stripe",
    category: "Payments",
    description: "Creates, emails and collects payment on customer invoices raised from deals.",
    fields: [
      { key: "stripeSecretKey", label: "Secret key", type: "password", placeholder: "sk_test_… / sk_live_…", required: true },
      {
        key: "stripeWebhookSecret",
        label: "Webhook signing secret",
        type: "password",
        placeholder: "whsec_…",
        help: "Required for invoice status to reconcile automatically.",
      },
    ],
    guide: {
      intro: "You need a Stripe secret key, plus a webhook for automatic reconciliation.",
      steps: [
        "Stripe Dashboard → Developers → API keys: copy the secret key (sk_test_… while testing).",
        "Developers → Webhooks → Add endpoint: URL {app}/api/stripe/webhook, events invoice.*.",
        "Copy the endpoint's signing secret (whsec_…) into the field here.",
        "Turn the Stripe plugin on under Super Admin → Plugins.",
      ],
      docsUrl: "https://dashboard.stripe.com/apikeys",
      docsLabel: "Stripe API keys",
    },
    configured: async () => (await getStripeConfig()).configured,
    test: () => adapt(verifyStripeKey, "Stripe key is valid"),
  },
  {
    id: "superpayments",
    name: "Super Payments",
    category: "Payments",
    description: "UK payment links raised from deals — customers earn cashback; a webhook marks them paid.",
    fields: [
      { key: "superSecretKey", label: "Secret key", type: "password", placeholder: "sk_test_… / sk_prod_…", required: true },
      { key: "superBrandId", label: "Brand ID", type: "text", placeholder: "UUID", required: true },
      { key: "superWebhookSecret", label: "Webhook Confirmation ID", type: "password", placeholder: "PWH_…" },
    ],
    guide: {
      intro: "You need a Super Payments merchant account (business.superpayments.com).",
      steps: [
        "In the Super Payments portal, create an API key (sk_test_… to trial, sk_prod_… for live).",
        "Copy your Brand ID (needed to create payment links).",
        "Add a webhook pointing at {app}/api/superpayments/webhook and paste its Confirmation ID (PWH_…).",
        "Turn the Super Payments plugin on under Super Admin → Plugins.",
      ],
      docsUrl: "https://docs.superpayments.com/",
      docsLabel: "Super Payments docs",
    },
    configured: async () => (await getSuperConfig()).configured,
    test: () => adapt(verifySuperKey, "Super Payments key is valid"),
  },
  {
    id: "leadfinder",
    name: "Lead Finder (Google Places)",
    category: "Lead generation",
    description: "Prospect search on Google Maps/Places, with Companies House enrichment. Business-email enrichment is the separate Hunter.io connector.",
    fields: [
      { key: "googleMapsApiKey", label: "Google Maps API key", type: "password", required: true },
      {
        key: "companiesHouseApiKey",
        label: "Companies House API key",
        type: "password",
        help: "Optional and free — UK company registry enrichment.",
      },
    ],
    guide: {
      intro: "Google powers the search; Companies House and the Hunter.io connector are optional enrichers.",
      steps: [
        "Google Cloud Console → enable 'Places API (New)' → create an API key restricted to it. Searches bill per request.",
        "Optional: register free at developer.company-information.service.gov.uk and create a key.",
        "Optional: connect the Hunter.io connector to attach business emails to each prospect.",
        "Turn the Lead Finder plugin on under Super Admin → Plugins, then prospect from the Lead Finder page.",
      ],
      docsUrl: "https://developers.google.com/maps/documentation/places/web-service/text-search",
      docsLabel: "Places API docs",
    },
    configured: async () => (await getLeadFinderConfig()).configured,
    test: testLeadFinder,
  },
  {
    id: "hunter",
    name: "Hunter.io",
    category: "Lead generation",
    description: "Business-email enrichment — finds email addresses for a company domain. Feeds Lead Finder prospect enrichment.",
    fields: [
      {
        key: "hunterApiKey",
        label: "Hunter.io API key",
        type: "password",
        required: true,
        help: "Finds business emails per domain during Lead Finder enrichment.",
      },
    ],
    guide: {
      intro: "One API key from Hunter.io. Lead Finder uses it to attach business emails to each prospect's domain.",
      steps: [
        "Sign up at hunter.io (a free tier is available).",
        "Open hunter.io/api-keys and copy your API key.",
        "Paste it here and Test. With the Lead Finder plugin on, prospects then get Hunter email enrichment automatically.",
      ],
      docsUrl: "https://hunter.io/api-keys",
      docsLabel: "Hunter.io API keys",
    },
    configured: async () => Boolean((await getCredentials()).hunterApiKey),
    test: verifyHunter,
  },
  {
    id: "gdrive",
    name: "Google Drive (Backups)",
    category: "Backups",
    description: "Full + incremental CRM backups shipped to a private Drive folder, restorable from Super Admin → Backups.",
    fields: [
      {
        key: "googleServiceAccountJson",
        label: "Service-account key JSON",
        type: "password",
        placeholder: '{"type":"service_account", …}',
        required: true,
        help: "Paste the whole JSON key file. It stays in the CRM database — never in a backup archive.",
      },
      {
        key: "googleDriveFolderId",
        label: "Backup folder ID",
        type: "text",
        placeholder: "1AbC…xyz",
        required: true,
        help: "The part after /folders/ in the folder's URL. Must be a folder in a SHARED DRIVE — service accounts can't write into My Drive.",
      },
    ],
    guide: {
      intro:
        "Backups are written by a Google service account into a Shared Drive folder. Google no longer lets service accounts store files in a normal My Drive folder (they have no storage quota), so a Shared Drive — a Google Workspace feature — is required.",
      steps: [
        "Google Cloud Console → create (or pick) a project → enable the 'Google Drive API'.",
        "IAM & Admin → Service Accounts → create one (no roles needed) → Keys → Add key → JSON. Paste the downloaded file here.",
        "In Google Drive (a Workspace account), create a SHARED DRIVE (left sidebar → Shared drives → +) — e.g. 'Roveki CRM backups'.",
        "Open the Shared Drive → Manage members → add the service account's email as Content manager.",
        "Use the Shared Drive itself (or a folder inside it): copy the ID from the URL into the field above, then Test.",
        "Note: personal Gmail accounts have no Shared Drives — a Workspace plan is needed for Drive backups.",
        "Run backups and restores from Super Admin → Backups. A weekly full + daily incremental also runs automatically on the cron tick.",
      ],
      docsUrl: "https://console.cloud.google.com/iam-admin/serviceaccounts",
      docsLabel: "Service accounts",
    },
    configured: driveConfigured,
    test: testDrive,
  },
  {
    id: "turnstile",
    name: "Cloudflare Turnstile",
    category: "Security",
    description:
      "Bot protection (CAPTCHA) on the staff login form — blocks automated credential-stuffing. Off by default; login is unaffected until BOTH keys are saved.",
    fields: [
      {
        key: "turnstileSiteKey",
        label: "Site key",
        type: "text",
        placeholder: "0x4AAAAAAA…",
        required: true,
        help: "Publishable — it appears in the login page HTML.",
      },
      { key: "turnstileSecretKey", label: "Secret key", type: "password", placeholder: "0x4AAAAAAA…", required: true },
    ],
    guide: {
      intro: "Create a free Turnstile widget in the Cloudflare dashboard — you need its Site key and Secret key.",
      steps: [
        "Cloudflare dashboard → Turnstile → Add widget.",
        "Add your app's hostname to the widget's allowed domains (include localhost for local testing).",
        "Widget mode 'Managed' is recommended. Copy the Site key and Secret key into the fields here.",
        "Once BOTH are saved, the CAPTCHA appears on the login form and every sign-in is verified server-side. Clearing either key turns it off again.",
      ],
      docsUrl: "https://developers.cloudflare.com/turnstile/",
      docsLabel: "Turnstile docs",
    },
    configured: isTurnstileConfigured,
    test: () => adapt(checkTurnstileSecret, "Turnstile secret key is valid"),
  },
];
