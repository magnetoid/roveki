/** settings/behavior.ts — operational preferences: sync window, attribution
 * window, service-cost estimates, and voice/calls settings. Reads/writes via ./core only. */
import { readStored, mergeCredentials, clean } from "./core";

/** How many months of order history the full sync pulls. 0 = all history.
 *  DB setting wins (Settings → Data), else SYNC_HISTORY_MONTHS env, else 24
 *  (ideal for RFM/cadence). */
export async function getSyncHistoryMonths(): Promise<number> {
  const s = await readStored();
  const dbVal = s.syncHistoryMonths;
  if (typeof dbVal === "number" && Number.isFinite(dbVal) && dbVal >= 0) return dbVal;
  const raw = clean(process.env.SYNC_HISTORY_MONTHS);
  const n = raw ? Number(raw) : 24;
  return Number.isFinite(n) && n >= 0 ? n : 24;
}

/** Persist the order-history window (months; 0 = all history). */
export async function setSyncHistoryMonths(months: number): Promise<void> {
  await mergeCredentials({ syncHistoryMonths: months });
}

/** Revenue-attribution window (days an order may follow an email click and
 * still count for that email). Clamped 1–30; default 5. */
export async function getAttributionWindowDays(): Promise<number> {
  const s = await readStored();
  const v = s.attributionWindowDays;
  if (typeof v === "number" && Number.isInteger(v)) return Math.min(30, Math.max(1, v));
  return 5;
}

/** Persist the attribution window (days, 1–30). */
export async function setAttributionWindowDays(days: number): Promise<void> {
  await mergeCredentials({ attributionWindowDays: Math.min(30, Math.max(1, Math.round(days))) });
}

/** Admin-entered monthly cost estimates (serviceId → GBP/month). */
export async function getServiceCosts(): Promise<Record<string, number>> {
  const s = await readStored();
  return s.serviceCosts ?? {};
}

/** Persist the per-service monthly cost estimates (Super Admin → Server & app). */
export async function setServiceCosts(costs: Record<string, number>): Promise<void> {
  await mergeCredentials({ serviceCosts: costs });
}

export interface VoiceSettings {
  callMode: "bridge" | "softphone";
  recording: boolean;
  recordingNotice: string;
  ringTimeout: number;
  amd: boolean;
  transcription: boolean;
  aiInsights: boolean;
  verifySignature: boolean;
  /** Accept incoming calls / SMS (default true). When false the matching Twilio
   * webhook rejects/ignores inbound, so nothing reaches the CRM. */
  inboundCallsEnabled: boolean;
  inboundSmsEnabled: boolean;
  /** Apply an inbound STOP/START to the CRM's own consent (default true). */
  inboundConsentKeywords: boolean;
  /** Master on/off for the whole Twilio connector (default true). When false,
   * inbound flags above resolve false too. */
  enabled: boolean;
}

export const DEFAULT_VOICE_NOTICE = "This call is recorded for quality and record keeping.";

const clampInt = (v: unknown, min: number, max: number, dflt: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};

/** Voice/calls options (Settings → Twilio) resolved with defaults. */
export async function getVoiceSettings(): Promise<VoiceSettings> {
  const s = await readStored();
  return {
    callMode: s.twilioCallMode === "softphone" ? "softphone" : "bridge",
    recording: s.voiceRecording !== false,
    recordingNotice:
      (typeof s.voiceRecordingNotice === "string" && s.voiceRecordingNotice.trim()) || DEFAULT_VOICE_NOTICE,
    ringTimeout: clampInt(s.voiceRingTimeout, 5, 600, 25),
    amd: s.voiceAmd === true,
    transcription: s.voiceTranscription !== false,
    aiInsights: s.voiceAiInsights !== false,
    verifySignature: s.voiceVerifySignature === true,
    // Master off forces both inbound flags off (webhooks read these).
    inboundCallsEnabled: s.twilioInboundCallsEnabled !== false && s.twilioEnabled !== false,
    inboundSmsEnabled: s.twilioInboundSmsEnabled !== false && s.twilioEnabled !== false,
    inboundConsentKeywords: s.twilioInboundConsentKeywords !== false,
    enabled: s.twilioEnabled !== false,
  };
}

/** Merge & persist voice options; returns the full resolved settings. */
export async function saveVoiceSettings(patch: Partial<VoiceSettings>): Promise<VoiceSettings> {
  // Only the keys this patch actually names are written (atomic jsonb merge) — a
  // whole-blob rewrite here could drop a secret another instance just saved.
  const set: Record<string, unknown> = {};
  if (patch.callMode !== undefined) set.twilioCallMode = patch.callMode === "softphone" ? "softphone" : "bridge";
  if (patch.recording !== undefined) set.voiceRecording = !!patch.recording;
  if (patch.recordingNotice !== undefined)
    set.voiceRecordingNotice = String(patch.recordingNotice).slice(0, 300) || DEFAULT_VOICE_NOTICE;
  if (patch.ringTimeout !== undefined) set.voiceRingTimeout = clampInt(patch.ringTimeout, 5, 600, 25);
  if (patch.amd !== undefined) set.voiceAmd = !!patch.amd;
  if (patch.transcription !== undefined) set.voiceTranscription = !!patch.transcription;
  if (patch.aiInsights !== undefined) set.voiceAiInsights = !!patch.aiInsights;
  if (patch.verifySignature !== undefined) set.voiceVerifySignature = !!patch.verifySignature;
  if (patch.inboundCallsEnabled !== undefined) set.twilioInboundCallsEnabled = !!patch.inboundCallsEnabled;
  if (patch.inboundSmsEnabled !== undefined) set.twilioInboundSmsEnabled = !!patch.inboundSmsEnabled;
  if (patch.inboundConsentKeywords !== undefined) set.twilioInboundConsentKeywords = !!patch.inboundConsentKeywords;
  if (patch.enabled !== undefined) set.twilioEnabled = !!patch.enabled;
  if (Object.keys(set).length) await mergeCredentials(set);
  return getVoiceSettings();
}

/**
 * How long a pasted shipping policy may be.
 *
 * It goes into an AI prompt on every suggestion, so an unbounded paste is both
 * a cost and a reliability problem — a 200 KB document would blow the context
 * and fail every request rather than degrading. 8 KB is several pages of rate
 * card, far more than any real one, and small enough to send every time.
 */
export const SHIPPING_POLICY_MAX = 8_000;

/**
 * The shop's delivery rules, in the owner's own words.
 *
 * Free text on purpose. Real rate cards ("free over £250 ex-VAT, £8.95 mainland,
 * £14.95 Highlands & NI, bulky items add £5") are full of thresholds and
 * exceptions that a structured editor would either mangle or take an afternoon
 * to enter. Pasting the text you already send customers is the whole point.
 *
 * It is ADVISORY. Nothing computes from it automatically — it produces a
 * suggestion a person clicks to accept, because a wrong delivery price becomes
 * a wrong customer charge. WooCommerce remains the authority: the draft editor's
 * "Get delivery options for this address" is still the number to trust when the
 * store can produce one.
 */
export async function getShippingPolicy(): Promise<string> {
  const s = await readStored();
  const v = s.shippingPolicy;
  return typeof v === "string" ? v.slice(0, SHIPPING_POLICY_MAX) : "";
}

/** Persist the shipping policy text (trimmed, capped). "" clears it. */
export async function setShippingPolicy(text: string): Promise<void> {
  await mergeCredentials({ shippingPolicy: String(text ?? "").trim().slice(0, SHIPPING_POLICY_MAX) });
}

/**
 * May the quote editor ask the store to price delivery for a real address?
 *
 * This is "Get delivery options for this address", which sends the basket and
 * the address to the store over the signed channel and gets back the rates
 * WooCommerce would actually charge. It is the most trustworthy delivery number
 * available — but it depends on the plugin being paired and reachable, and on
 * shipping methods that can rate without a front-end cart. A shop whose methods
 * can't (or that hasn't paired the plugin) gets a button that only ever fails,
 * so this turns it off and leaves the configured rate list and the written
 * rules, both of which work standalone.
 *
 * **ABSENT MEANS ON, deliberately, and this is not a safety switch.** The
 * default elsewhere in this app is the opposite — `wpWriteEnabled` and the
 * Omnisend push are off until an admin says otherwise, because those CHANGE
 * someone else's system. This one only asks a question and changes nothing, and
 * it has been on for every install since it shipped; defaulting it off would
 * silently remove a working feature from every shop on upgrade.
 */
export async function isStoreShippingQuotesEnabled(): Promise<boolean> {
  const s = await readStored();
  return s.storeShippingQuotesEnabled !== false;
}

/** Turn the store's delivery pricing on or off for the quote editor. */
export async function setStoreShippingQuotesEnabled(enabled: boolean): Promise<void> {
  await mergeCredentials({ storeShippingQuotesEnabled: enabled });
}
