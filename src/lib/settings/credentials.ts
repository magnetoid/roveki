/** settings/credentials.ts — Woo/Omnisend config checks, simulation mode, and the
 * masked CredentialsStatus view for the Settings UI. Reads/writes via ./core only. */
import { getCredentials, readStored, mergeCredentials, clean } from "./core";
import { gatewayEnvAvailable } from "./ai";

export async function isWooConfigured(): Promise<boolean> {
  const c = await getCredentials();
  return Boolean(c.wooStoreUrl && c.wooConsumerKey && c.wooConsumerSecret);
}
/** A Medusa v2 store is connected. Medusa and WooCommerce are ALTERNATIVES —
 * one store connects at a time (charter) — and both write the same mirror. */
export async function isMedusaConfigured(): Promise<boolean> {
  const c = await getCredentials();
  return Boolean(c.medusaStoreUrl && c.medusaApiKey);
}
export async function isOmnisendConfigured(): Promise<boolean> {
  const c = await getCredentials();
  return Boolean(c.omnisendApiKey);
}
/** Whether the app is allowed to PUSH (write) to Omnisend. Off by default — opt-in only. */
export async function isOmnisendWriteEnabled(): Promise<boolean> {
  const s = await readStored();
  return s.omnisendWriteEnabled === true;
}
/** Toggle the Omnisend write master switch. */
export async function setOmnisendWriteEnabled(enabled: boolean): Promise<void> {
  await mergeCredentials({ omnisendWriteEnabled: enabled });
}

/** Whether the app is allowed to WRITE to the store (create pending orders via
 * the WP action channel). Off by default — opt-in only (ADR 0026). This is the
 * narrow, audited exception to "WooCommerce is read-only": even a fully-paired,
 * capable plugin does not accept a store mutation until an admin flips this on. */
export async function isWpWriteEnabled(): Promise<boolean> {
  const s = await readStored();
  return s.wpWriteEnabled === true;
}
/** Toggle the WooCommerce write master switch (ADR 0026). */
export async function setWpWriteEnabled(enabled: boolean): Promise<void> {
  await mergeCredentials({ wpWriteEnabled: enabled });
}

/** Developer/simulation mode: true = block + simulate ALL outbound sends. Off by default. */
export async function isSimulationMode(): Promise<boolean> {
  const s = await readStored();
  return s.simulationMode === true;
}
/** Toggle the global simulation (developer) mode. */
export async function setSimulationMode(enabled: boolean): Promise<void> {
  await mergeCredentials({ simulationMode: enabled });
}

/** Masked view for the Settings UI — never returns secret values. */
export interface CredentialsStatus {
  wooStoreUrl: string | null;
  wooConsumerKey: string | null; // masked
  wooConsumerSecret: string | null; // masked
  medusaStoreUrl: string | null;
  medusaApiKey: string | null; // masked
  omnisendApiKey: string | null; // masked
  omnisendReadonlyApiKey: string | null; // masked
  anthropicApiKey: string | null; // masked
  aiSummaryModel: string | null;
  aiProvider: string; // "anthropic" | "vercel"
  aiGatewayApiKey: string | null; // masked
  /** Gateway usable: a stored key, or AI_GATEWAY_API_KEY in the environment. */
  aiGatewayConfigured: boolean;
  omnisendWriteEnabled: boolean;
  wpWriteEnabled: boolean;
  // Client messaging channels (phone numbers/channel ids are shown in clear; tokens masked).
  twilioAccountSid: string | null; // masked
  twilioAuthToken: string | null; // masked
  twilioSmsFrom: string | null;
  twilioWhatsappFrom: string | null;
  twilioConfigured: boolean;
  telegramBotToken: string | null; // masked
  telegramChatId: string | null;
  telegramConfigured: boolean;
  // Email inbox (IMAP receive) + SMTP send (e.g. Gmail).
  imapHost: string | null;
  imapPort: string | null;
  imapUser: string | null;
  imapSecure: string | null;
  imapConfigured: boolean;
  smtpHost: string | null;
  smtpPort: string | null;
  smtpUser: string | null;
  smtpSecure: string | null;
  smtpFrom: string | null;
  smtpConfigured: boolean;
  // Payments (Stripe plugin) — keys masked.
  stripeSecretKey: string | null; // masked
  stripeWebhookSecret: string | null; // masked
  stripeConfigured: boolean;
  stripeMode: "live" | "test" | null;
  superSecretKey: string | null; // masked
  superBrandId: string | null;
  superWebhookSecret: string | null; // masked
  superConfigured: boolean;
  superMode: "live" | "test" | null;
  // Lead Finder plugin — keys masked.
  googleMapsApiKey: string | null; // masked
  hunterApiKey: string | null; // masked
  companiesHouseApiKey: string | null; // masked
  leadFinderConfigured: boolean;
  // Login protection (Cloudflare Turnstile) — site key shown in clear (publishable), secret masked.
  turnstileSiteKey: string | null;
  turnstileSecretKey: string | null; // masked
  turnstileConfigured: boolean;
  fromEnv: { woo: boolean; omnisend: boolean; anthropic: boolean };
}

const mask = (v: string | undefined): string | null => (v ? `••••${v.slice(-4)}` : null);

export async function credentialsStatus(): Promise<CredentialsStatus> {
  const c = await getCredentials();
  const s = await readStored();
  return {
    wooStoreUrl: c.wooStoreUrl ?? null,
    wooConsumerKey: mask(c.wooConsumerKey),
    wooConsumerSecret: mask(c.wooConsumerSecret),
    medusaStoreUrl: c.medusaStoreUrl ?? null,
    medusaApiKey: mask(c.medusaApiKey),
    omnisendApiKey: mask(c.omnisendApiKey),
    omnisendReadonlyApiKey: mask(c.omnisendReadonlyApiKey),
    anthropicApiKey: mask(c.anthropicApiKey),
    aiSummaryModel: c.aiSummaryModel ?? null,
    aiProvider: c.aiProvider ?? "anthropic",
    aiGatewayApiKey: mask(c.aiGatewayApiKey),
    aiGatewayConfigured: Boolean(c.aiGatewayApiKey) || gatewayEnvAvailable(),
    omnisendWriteEnabled: s.omnisendWriteEnabled === true,
    wpWriteEnabled: s.wpWriteEnabled === true,
    twilioAccountSid: mask(c.twilioAccountSid),
    twilioAuthToken: mask(c.twilioAuthToken),
    twilioSmsFrom: c.twilioSmsFrom ?? null,
    twilioWhatsappFrom: c.twilioWhatsappFrom ?? null,
    twilioConfigured: Boolean(
      c.twilioAccountSid && c.twilioAuthToken && (c.twilioSmsFrom || c.twilioWhatsappFrom || c.twilioMessagingServiceSid),
    ),
    telegramBotToken: mask(c.telegramBotToken),
    telegramChatId: c.telegramChatId ?? null,
    telegramConfigured: Boolean(c.telegramBotToken && c.telegramChatId),
    imapHost: c.imapHost ?? null,
    imapPort: c.imapPort ?? null,
    imapUser: c.imapUser ?? null,
    imapSecure: c.imapSecure ?? null,
    imapConfigured: Boolean(c.imapHost && c.imapUser && c.imapPassword),
    smtpHost: c.smtpHost ?? null,
    smtpPort: c.smtpPort ?? null,
    smtpUser: c.smtpUser ?? null,
    smtpSecure: c.smtpSecure ?? null,
    smtpFrom: c.smtpFrom ?? null,
    smtpConfigured: Boolean(c.smtpHost && c.smtpUser && c.smtpPassword),
    stripeSecretKey: mask(c.stripeSecretKey),
    stripeWebhookSecret: mask(c.stripeWebhookSecret),
    stripeConfigured: Boolean(c.stripeSecretKey),
    // Classify by the "_live_" segment (matches getStripeConfig), not an "sk_live"
    // prefix — a restricted live key (rk_live_…) is also live and must not read as
    // "test", or an operator could send real invoices believing they're in test.
    stripeMode: c.stripeSecretKey ? (/_live_/.test(c.stripeSecretKey) ? "live" : "test") : null,
    superSecretKey: mask(c.superSecretKey),
    superBrandId: c.superBrandId ?? null,
    superWebhookSecret: mask(c.superWebhookSecret),
    superConfigured: Boolean(c.superSecretKey && c.superBrandId),
    superMode: c.superSecretKey ? (c.superSecretKey.startsWith("sk_prod") ? "live" : "test") : null,
    googleMapsApiKey: mask(c.googleMapsApiKey),
    hunterApiKey: mask(c.hunterApiKey),
    companiesHouseApiKey: mask(c.companiesHouseApiKey),
    leadFinderConfigured: Boolean(c.googleMapsApiKey),
    turnstileSiteKey: c.turnstileSiteKey ?? null,
    turnstileSecretKey: mask(c.turnstileSecretKey),
    turnstileConfigured: Boolean(c.turnstileSiteKey && c.turnstileSecretKey),
    fromEnv: {
      woo: !s.wooConsumerKey && Boolean(clean(process.env.WOO_CONSUMER_KEY)),
      omnisend: !s.omnisendApiKey && Boolean(clean(process.env.OMNISEND_API_KEY)),
      anthropic: !s.anthropicApiKey && Boolean(clean(process.env.ANTHROPIC_API_KEY)),
    },
  };
}
