/**
 * Twilio Voice client (Calls plugin) — fetch-based, no SDK, same style as the
 * SMS sender in lib/messaging. Two APIs:
 *  - Voice REST (api.twilio.com): create the operator-first bridge call and
 *    stream recordings.
 *  - Conversation Intelligence (intelligence.twilio.com/v2): transcribe the
 *    dual-channel recording into text. Docs: twilio.com/docs/conversational-intelligence
 *
 * Call flow: we ring the OPERATOR first (parent leg); when they answer, the
 * bridge TwiML dials the CLIENT (child leg) with dual-channel recording. A
 * whisper on the child leg announces the recording before connecting.
 */
import { getCredentials, isSimulationMode } from "@/lib/settings";

const VI_BASE = "https://intelligence.twilio.com/v2";
const VI_SERVICE_NAME = "derma-crm";

interface TwilioAuth {
  sid: string;
  token: string;
  voiceFrom: string;
}

class VoiceError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "VoiceError";
    this.status = status;
  }
}

async function voiceAuth(): Promise<TwilioAuth> {
  const c = await getCredentials();
  const voiceFrom = c.twilioVoiceFrom ?? c.twilioSmsFrom;
  if (!c.twilioAccountSid || !c.twilioAuthToken || !voiceFrom) {
    throw new VoiceError("Twilio Voice is not configured (needs account SID, auth token and a from number).", 503);
  }
  return { sid: c.twilioAccountSid, token: c.twilioAuthToken, voiceFrom };
}

const basic = (a: TwilioAuth) => "Basic " + Buffer.from(`${a.sid}:${a.token}`).toString("base64");

async function twilioForm<T>(a: TwilioAuth, url: string, form: URLSearchParams): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: basic(a), "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string; code?: number };
  if (!res.ok) throw new VoiceError(json.message ?? `Twilio error (HTTP ${res.status}).`, res.status >= 500 ? 502 : res.status);
  return json;
}

async function twilioGet<T>(a: TwilioAuth, url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: basic(a) },
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new VoiceError(json.message ?? `Twilio error (HTTP ${res.status}).`, res.status >= 500 ? 502 : res.status);
  return json;
}

/* ------------------------------------------------------------------ */
/* Outbound bridge call                                                */
/* ------------------------------------------------------------------ */

export interface StartCallInput {
  operatorNumber: string; // rung first
  /** Webhook URLs (public, already carrying ?key=…&call=… query). */
  bridgeUrl: string;
  statusUrl: string;
  /** Seconds to ring the operator before giving up (Settings → Twilio). */
  timeout?: number;
  /** Answering-machine detection on the operator leg. */
  amd?: boolean;
}

/** Ring the operator; on answer Twilio requests bridgeUrl for the dial TwiML.
 * Returns the parent-leg Call SID and the caller id used. */
export async function startBridgeCall(input: StartCallInput): Promise<{ callSid: string; from: string }> {
  const a = await voiceAuth();
  // Simulation mode: never actually dial. (placeCall also short-circuits earlier.)
  if (await isSimulationMode()) return { callSid: "simulated", from: a.voiceFrom };
  const form = new URLSearchParams({
    To: input.operatorNumber,
    From: a.voiceFrom,
    Url: input.bridgeUrl,
    Method: "POST",
    StatusCallback: input.statusUrl,
    StatusCallbackMethod: "POST",
    Timeout: String(input.timeout ?? 25),
  });
  if (input.amd) form.append("MachineDetection", "Enable");
  for (const ev of ["initiated", "ringing", "answered", "completed"]) form.append("StatusCallbackEvent", ev);
  const json = await twilioForm<{ sid: string }>(a, `https://api.twilio.com/2010-04-01/Accounts/${a.sid}/Calls.json`, form);
  return { callSid: json.sid, from: a.voiceFrom };
}

const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** TwiML served to the operator leg once they pick up: dial the client with
 * dual-channel recording; the whisper URL plays the recording notice to the
 * client before the two are connected. */
export function bridgeTwiml(opts: {
  clientNumber: string;
  callerId: string;
  recordingCallbackUrl: string;
  whisperUrl: string;
  childStatusUrl: string;
  /** Record the call (dual-channel) + play the recorded notice. Off → neither. */
  record: boolean;
}): string {
  const operatorSay = opts.record ? "Connecting you now. This call is recorded." : "Connecting you now.";
  const recordAttrs = opts.record
    ? `record="record-from-answer-dual" recordingStatusCallback="${xmlEscape(opts.recordingCallbackUrl)}" recordingStatusCallbackEvent="completed" `
    : "";
  // The whisper (recorded notice to the client) only plays when recording is on.
  const numberUrl = opts.record ? `url="${xmlEscape(opts.whisperUrl)}" ` : "";
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    "<Response>" +
    `<Say voice="alice">${operatorSay}</Say>` +
    `<Dial callerId="${xmlEscape(opts.callerId)}" ${recordAttrs}answerOnBridge="true">` +
    `<Number ${numberUrl}statusCallback="${xmlEscape(opts.childStatusUrl)}" ` +
    'statusCallbackEvent="initiated ringing answered completed">' +
    xmlEscape(opts.clientNumber) +
    "</Number></Dial></Response>"
  );
}

/** Whisper TwiML — the recorded-call notice played to the client before the
 * bridge completes. The notice text is configurable (Settings → Twilio). */
export function whisperTwiml(notice = "This call is recorded for quality and record keeping."): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<Response><Say voice="alice">${xmlEscape(notice)}</Say></Response>`
  );
}

/** Empty TwiML acknowledgment for callbacks that must return XML. */
export function emptyTwiml(): string {
  return '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';
}

/** Stream a recording's MP3 (Twilio media URLs require basic auth). */
export async function fetchRecordingAudio(recordingUrl: string): Promise<Response> {
  const a = await voiceAuth();
  const url = recordingUrl.endsWith(".mp3") ? recordingUrl : `${recordingUrl}.mp3`;
  return fetch(url, { headers: { Authorization: basic(a) }, signal: AbortSignal.timeout(30_000) });
}

/* ------------------------------------------------------------------ */
/* Settings-tab test tools                                             */
/* ------------------------------------------------------------------ */

/** Ring the operator with a short spoken confirmation — no client, no recording.
 * A self-contained "is voice working?" test using inline TwiML (no webhook). */
export async function placeTestCall(toOperator: string): Promise<{ callSid: string }> {
  const a = await voiceAuth();
  if (await isSimulationMode()) return { callSid: "simulated" };
  const twiml =
    '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="alice">' +
    "This is a test call from your C R M. Your Twilio voice integration is working. Goodbye." +
    "</Say></Response>";
  const form = new URLSearchParams({ To: toOperator, From: a.voiceFrom, Twiml: twiml });
  const json = await twilioForm<{ sid: string }>(a, `https://api.twilio.com/2010-04-01/Accounts/${a.sid}/Calls.json`, form);
  return { callSid: json.sid };
}

/** Ask Twilio to end a live call (hang up). Completing the PARENT (operator) leg
 * tears down the bridge. Best-effort: ending an already-finished call throws a
 * Twilio 400 which the caller treats as "already done". */
export async function endCall(callSid: string): Promise<void> {
  const a = await voiceAuth();
  if (await isSimulationMode()) return;
  await twilioForm(
    a,
    `https://api.twilio.com/2010-04-01/Accounts/${a.sid}/Calls/${encodeURIComponent(callSid)}.json`,
    new URLSearchParams({ Status: "completed" }),
  );
}

export interface TwilioNumber {
  phoneNumber: string;
  friendlyName: string;
  sms: boolean;
  voice: boolean;
  mms: boolean;
}

/** List the account's Twilio phone numbers (read-only). Needs only SID + token,
 * so it works before a sender number is configured. */
export async function listIncomingNumbers(): Promise<TwilioNumber[]> {
  const c = await getCredentials();
  if (!c.twilioAccountSid || !c.twilioAuthToken) {
    throw new VoiceError("Twilio isn't configured (needs account SID and auth token).", 503);
  }
  const a: TwilioAuth = { sid: c.twilioAccountSid, token: c.twilioAuthToken, voiceFrom: "" };
  const json = await twilioGet<{
    incoming_phone_numbers?: {
      phone_number: string;
      friendly_name: string;
      capabilities?: { sms?: boolean; voice?: boolean; mms?: boolean };
    }[];
  }>(a, `https://api.twilio.com/2010-04-01/Accounts/${a.sid}/IncomingPhoneNumbers.json?PageSize=100`);
  return (json.incoming_phone_numbers ?? []).map((n) => ({
    phoneNumber: n.phone_number,
    friendlyName: n.friendly_name,
    sms: !!n.capabilities?.sms,
    voice: !!n.capabilities?.voice,
    mms: !!n.capabilities?.mms,
  }));
}

/* ------------------------------------------------------------------ */
/* Conversation Intelligence (transcription)                           */
/* ------------------------------------------------------------------ */

interface ViService {
  sid: string;
  unique_name?: string;
}

/** Find (or lazily create) our Conversation Intelligence service. The service
 * carries the webhook that tells us a transcript finished. */
export async function ensureViService(webhookUrl: string): Promise<string> {
  const a = await voiceAuth();
  const list = await twilioGet<{ services?: ViService[] }>(a, `${VI_BASE}/Services?PageSize=50`);
  const existing = (list.services ?? []).find((s) => s.unique_name === VI_SERVICE_NAME);
  if (existing) return existing.sid;
  const created = await twilioForm<ViService>(
    a,
    `${VI_BASE}/Services`,
    new URLSearchParams({ UniqueName: VI_SERVICE_NAME, WebhookUrl: webhookUrl, WebhookHttpMethod: "POST" }),
  );
  return created.sid;
}

/** Kick off transcription of a call recording. Returns the transcript sid (GT…). */
export async function createTranscript(serviceSid: string, recordingSid: string): Promise<string> {
  const a = await voiceAuth();
  const form = new URLSearchParams({
    ServiceSid: serviceSid,
    Channel: JSON.stringify({ media_properties: { source_sid: recordingSid } }),
  });
  const json = await twilioForm<{ sid: string }>(a, `${VI_BASE}/Transcripts`, form);
  return json.sid;
}

export type TranscriptStatus = "queued" | "in-progress" | "completed" | "failed" | "canceled";

export async function getTranscriptStatus(transcriptSid: string): Promise<TranscriptStatus> {
  const a = await voiceAuth();
  const json = await twilioGet<{ status: TranscriptStatus }>(a, `${VI_BASE}/Transcripts/${transcriptSid}`);
  return json.status;
}

interface ViSentence {
  transcript?: string;
  media_channel?: number;
  sentence_index?: number;
}

/** Fetch a completed transcript's sentences and format them as a readable
 * two-speaker text. Dual-channel dial recordings: channel 1 = operator leg,
 * channel 2 = client leg. */
export async function fetchTranscriptText(transcriptSid: string): Promise<string> {
  const a = await voiceAuth();
  const json = await twilioGet<{ sentences?: ViSentence[] }>(
    a,
    `${VI_BASE}/Transcripts/${transcriptSid}/Sentences?PageSize=1000`,
  );
  const sentences = (json.sentences ?? [])
    .filter((s) => (s.transcript ?? "").trim())
    .sort((x, y) => (x.sentence_index ?? 0) - (y.sentence_index ?? 0));
  const speaker = (ch?: number) => (ch === 2 ? "Client" : ch === 1 ? "Operator" : "Speaker");
  const lines: string[] = [];
  let lastSpeaker = "";
  for (const s of sentences) {
    const who = speaker(s.media_channel);
    const text = (s.transcript ?? "").trim();
    if (who === lastSpeaker && lines.length) {
      lines[lines.length - 1] += ` ${text}`;
    } else {
      lines.push(`${who}: ${text}`);
      lastSpeaker = who;
    }
  }
  return lines.join("\n");
}
