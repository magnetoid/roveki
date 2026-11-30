"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleAlertIcon, CircleCheckIcon, LoaderCircleIcon, PhoneIcon, RefreshCwIcon, SaveIcon, SendIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { VoiceSettings } from "@/lib/settings";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

export interface TwilioStatus {
  hasAccountSid: boolean;
  hasAuthToken: boolean;
  hasWebhookSecret: boolean;
  smsFrom: string;
  whatsappFrom: string;
  messagingServiceSid: string;
  voiceFrom: string;
  // Browser softphone (identifiers prefill; the secret stays masked).
  apiKeySid: string;
  twimlAppSid: string;
  hasApiKeySecret: boolean;
}

interface TwilioNumberView {
  phoneNumber: string;
  friendlyName: string;
  sms: boolean;
  voice: boolean;
  mms: boolean;
}

export const OPERATOR_PHONE_KEY = "roveki-operator-phone";
const inputMono = "font-mono text-sm";

/** Master on/off for the whole Twilio connector. Saves immediately. When off,
 * isTwilioConfigured() is false everywhere (SMS/WhatsApp hide, connector goes
 * inactive), outbound sends are blocked, and inbound webhooks are ignored —
 * without deleting the credentials below. */
export function MasterToggleCard({ initial }: { initial: VoiceSettings }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [busy, setBusy] = useState(false);

  async function toggle(next: boolean) {
    setBusy(true);
    setEnabled(next);
    try {
      const res = await fetch("/api/settings/twilio-voice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      if (!res.ok) throw new Error();
      toast.success(next ? "Twilio turned on" : "Twilio turned off");
      router.refresh();
    } catch {
      setEnabled(!next);
      toast.error("Failed to update");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={enabled ? undefined : "border-amber-500/40 bg-amber-500/5"}>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <CardTitle className="text-base">Twilio {enabled ? "is on" : "is off"}</CardTitle>
            <CardDescription>
              {enabled
                ? "SMS, WhatsApp and phone calls via Twilio are active."
                : "All Twilio SMS, WhatsApp and calls are disabled — inbound and outbound. Your credentials are kept; turn it back on any time."}
            </CardDescription>
          </div>
          <Switch checked={enabled} onCheckedChange={toggle} disabled={busy} aria-label="Twilio enabled" />
        </div>
      </CardHeader>
    </Card>
  );
}

/** Browser softphone credentials (Voice SDK). Foundation only — the in-browser
 * dialpad ships next; this readies the API Key + TwiML App so tokens can mint. */
export function SoftphoneCard({ initial }: { initial: TwilioStatus }) {
  const router = useRouter();
  const [apiKeySid, setApiKeySid] = useState(initial.apiKeySid);
  const [apiKeySecret, setApiKeySecret] = useState("");
  const [twimlAppSid, setTwimlAppSid] = useState(initial.twimlAppSid);
  const [saving, setSaving] = useState(false);
  const configured = Boolean(initial.hasAccountSid && initial.apiKeySid && initial.hasApiKeySecret && initial.twimlAppSid);

  async function save() {
    setSaving(true);
    try {
      const body: Record<string, string> = {
        twilioApiKeySid: apiKeySid.trim(),
        twilioTwimlAppSid: twimlAppSid.trim(),
      };
      if (apiKeySecret.trim()) body.twilioApiKeySecret = apiKeySecret.trim();
      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Save failed");
      toast.success("Softphone settings saved");
      setApiKeySecret("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Browser softphone (beta)</CardTitle>
        <CardDescription>
          Call from the browser instead of ringing your phone. It needs a Twilio API Key and a TwiML App:
          <br />
          1) Twilio Console → Account → API keys &amp; tokens → create a Standard key (copy the SID + Secret).
          <br />
          2) Voice → TwiML Apps → create one; set its Voice Request URL (POST) to{" "}
          <code className="break-all">https://&lt;your-app&gt;/api/webhooks/voice/softphone?key=&lt;your inbound webhook secret&gt;</code>.
          <br />
          3) Paste the API Key SID, Secret and TwiML App SID here. The in-browser dialpad ships next — this readies the
          calling token.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label="API Key SID" hint="Standard key SID (SK…)">
          <Input value={apiKeySid} placeholder="SK…" onChange={(e) => setApiKeySid(e.target.value)} className={inputMono} />
        </Field>
        <Field label="API Key secret" hint={initial.hasApiKeySecret ? "Configured · leave blank to keep" : "Not set"}>
          <Input
            type="password"
            value={apiKeySecret}
            placeholder={initial.hasApiKeySecret ? "••••••••••••" : "the API key secret"}
            onChange={(e) => setApiKeySecret(e.target.value)}
            className={inputMono}
            autoComplete="off"
          />
        </Field>
        <Field label="TwiML App SID" hint="Its Voice URL → the softphone webhook (AP…)">
          <Input value={twimlAppSid} placeholder="AP…" onChange={(e) => setTwimlAppSid(e.target.value)} className={inputMono} />
        </Field>
        <div className="flex items-end">
          <span className={`text-xs ${configured ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}>
            {configured ? "✓ Configured — access tokens will mint; dialpad coming soon" : "Not fully configured yet"}
          </span>
        </div>
        <div className="sm:col-span-2">
          <Button onClick={save} disabled={saving}>
            {saving ? <LoaderCircleIcon className="animate-spin" /> : <SaveIcon />} Save softphone settings
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function VoiceOptionsCard({ initial }: { initial: VoiceSettings }) {
  const router = useRouter();
  const [v, setV] = useState<VoiceSettings>(initial);
  const [saving, setSaving] = useState(false);

  function set<K extends keyof VoiceSettings>(k: K, val: VoiceSettings[K]) {
    setV((prev) => ({ ...prev, [k]: val }));
  }

  async function save() {
    setSaving(true);
    try {
      // The master on/off (enabled) is owned by MasterToggleCard — don't resend it
      // here or a stale value could clobber a just-made master toggle.
      const rest = { ...v } as Record<string, unknown>;
      delete rest.enabled;
      const res = await fetch("/api/settings/twilio-voice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(rest),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Save failed");
      toast.success("Call options saved");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Calls &amp; SMS options</CardTitle>
        <CardDescription>
          Turn incoming calls and SMS on or off, and control how outbound calls behave — recording, transcription and AI insights.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label="Receive incoming calls" hint="When off, calls to your Twilio number are rejected — nothing rings or logs.">
          <BoolSelect value={v.inboundCallsEnabled} onChange={(x) => set("inboundCallsEnabled", x)} />
        </Field>
        <Field label="Receive incoming SMS" hint="When off, inbound texts are ignored and never enter the CRM inbox. WhatsApp is unaffected.">
          <BoolSelect value={v.inboundSmsEnabled} onChange={(x) => set("inboundSmsEnabled", x)} />
        </Field>
        <Field
          label="Apply STOP / START to consent"
          hint="On: a customer texting STOP is marked Do not contact, so automations and campaigns stop too. Off: only Twilio's own opt-out applies — it still blocks the text at the network, but the CRM will keep thinking it may contact them. Leave on unless consent is managed elsewhere."
          className="sm:col-span-2"
        >
          <BoolSelect value={v.inboundConsentKeywords} onChange={(x) => set("inboundConsentKeywords", x)} />
        </Field>
        <Field label="Call mode" hint="Bridge rings your phone, then connects the client. Browser softphone is coming soon." className="sm:col-span-2">
          <NativeSelect
            className="w-full"
            value={v.callMode}
            onChange={(e) => set("callMode", e.target.value === "softphone" ? "softphone" : "bridge")}
          >
            <NativeSelectOption value="bridge">Bridge — ring my phone</NativeSelectOption>
            <NativeSelectOption value="softphone" disabled>
              Browser softphone (coming soon)
            </NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field label="Ring timeout (seconds)" hint="How long to ring your phone before giving up">
          <Input
            type="number"
            min={5}
            max={600}
            value={v.ringTimeout}
            onChange={(e) => set("ringTimeout", Number(e.target.value))}
            className="w-32"
          />
        </Field>
        <Field label="Record calls" hint="Dual-channel recording, with a spoken notice to the client">
          <BoolSelect value={v.recording} onChange={(x) => set("recording", x)} />
        </Field>
        <Field label="Voicemail detection" hint="Hang up / mark no-answer when a machine picks up">
          <BoolSelect value={v.amd} onChange={(x) => set("amd", x)} />
        </Field>
        {v.recording ? (
          <Field label="Recorded-call notice" hint="Spoken to the client before connecting" className="sm:col-span-2">
            <Input value={v.recordingNotice} maxLength={300} onChange={(e) => set("recordingNotice", e.target.value)} />
          </Field>
        ) : null}
        <Field label="Transcription" hint="Transcribe recordings to searchable text (Twilio Voice Intelligence)">
          <BoolSelect value={v.transcription} onChange={(x) => set("transcription", x)} />
        </Field>
        <Field label="AI insights" hint="Summary, action items and a follow-up draft from each transcript">
          <BoolSelect value={v.aiInsights} onChange={(x) => set("aiInsights", x)} />
        </Field>
        <Field
          label="Verify Twilio signatures"
          hint="Require a valid X-Twilio-Signature on every call webhook — recommended once your public URL is stable. When off, the URL secret alone authorizes (the default)."
          className="sm:col-span-2"
        >
          <BoolSelect value={v.verifySignature} onChange={(x) => set("verifySignature", x)} />
        </Field>
        <div className="sm:col-span-2">
          <Button onClick={save} disabled={saving}>
            {saving ? <LoaderCircleIcon className="animate-spin" /> : <SaveIcon />} Save call options
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`grid gap-1.5 ${className ?? ""}`}>
      <Label>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function BoolSelect({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <NativeSelect className="w-full" value={value ? "1" : "0"} onChange={(e) => onChange(e.target.value === "1")}>
      <NativeSelectOption value="1">On</NativeSelectOption>
      <NativeSelectOption value="0">Off</NativeSelectOption>
    </NativeSelect>
  );
}

export function CredentialsCard({
  initial,
  state,
  set,
  onSave,
  saving,
}: {
  initial: TwilioStatus;
  state: {
    accountSid: string;
    authToken: string;
    webhookSecret: string;
    smsFrom: string;
    whatsappFrom: string;
    messagingServiceSid: string;
    voiceFrom: string;
  };
  set: {
    setAccountSid: (v: string) => void;
    setAuthToken: (v: string) => void;
    setWebhookSecret: (v: string) => void;
    setSmsFrom: (v: string) => void;
    setWhatsappFrom: (v: string) => void;
    setMessagingServiceSid: (v: string) => void;
    setVoiceFrom: (v: string) => void;
  };
  onSave: () => void;
  saving: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Credentials</CardTitle>
        <CardDescription>
          Powers SMS, WhatsApp and voice calls. Secrets are never shown back — leave a secret field blank to keep the
          current value.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label="Account SID" hint={initial.hasAccountSid ? "Configured · leave blank to keep" : "Not set (AC…)"}>
          <Input
            type="password"
            value={state.accountSid}
            placeholder={initial.hasAccountSid ? "••••••••••••" : "AC…"}
            onChange={(e) => set.setAccountSid(e.target.value)}
            className={inputMono}
            autoComplete="off"
          />
        </Field>
        <Field label="Auth token" hint={initial.hasAuthToken ? "Configured · leave blank to keep" : "Not set"}>
          <Input
            type="password"
            value={state.authToken}
            placeholder={initial.hasAuthToken ? "••••••••••••" : "your auth token"}
            onChange={(e) => set.setAuthToken(e.target.value)}
            className={inputMono}
            autoComplete="off"
          />
        </Field>
        <Field label="SMS from number" hint="E.164, e.g. +447700900123">
          <Input value={state.smsFrom} placeholder="+447700900123" onChange={(e) => set.setSmsFrom(e.target.value)} />
        </Field>
        <Field label="WhatsApp from" hint="e.g. whatsapp:+447700900123">
          <Input
            value={state.whatsappFrom}
            placeholder="whatsapp:+447700900123"
            onChange={(e) => set.setWhatsappFrom(e.target.value)}
          />
        </Field>
        <Field label="Voice caller ID" hint="Shown to clients on calls · falls back to the SMS number">
          <Input value={state.voiceFrom} placeholder="+447700900123" onChange={(e) => set.setVoiceFrom(e.target.value)} />
        </Field>
        <Field label="Messaging Service SID" hint="Optional (MG…) — used instead of a from number when set">
          <Input
            value={state.messagingServiceSid}
            placeholder="MG…"
            onChange={(e) => set.setMessagingServiceSid(e.target.value)}
            className={inputMono}
          />
        </Field>
        <Field label="Inbound webhook secret" hint={initial.hasWebhookSecret ? "Configured · gates inbound + voice webhooks" : "Set any hard-to-guess string"}>
          <Input
            type="password"
            value={state.webhookSecret}
            placeholder={initial.hasWebhookSecret ? "••••••••••••" : "a hard-to-guess string"}
            onChange={(e) => set.setWebhookSecret(e.target.value)}
            className={inputMono}
            autoComplete="off"
          />
        </Field>
        <div className="sm:col-span-2">
          <Button onClick={onSave} disabled={saving}>
            {saving ? <LoaderCircleIcon className="animate-spin" /> : <SaveIcon />} Save Twilio settings
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

type Busy = null | "connection" | "sms" | "whatsapp" | "call";

export function TestToolsCard() {
  const [to, setTo] = useState("");
  const [callTo, setCallTo] = useState(() =>
    typeof window === "undefined" ? "" : window.localStorage.getItem(OPERATOR_PHONE_KEY) ?? "",
  );
  const [busy, setBusy] = useState<Busy>(null);
  const [conn, setConn] = useState<{ ok: boolean; message: string } | null>(null);

  async function run(action: Busy, payload: Record<string, string> = {}) {
    if (!action) return;
    setBusy(action);
    if (action === "connection") setConn(null);
    try {
      const res = await fetch("/api/twilio/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        latencyMs?: number;
      };
      if (action === "connection") {
        setConn({ ok: !!d.ok, message: d.ok ? `${d.message ?? "Connected."}${d.latencyMs ? ` (${d.latencyMs}ms)` : ""}` : d.message ?? d.error ?? "Failed" });
      } else if (d.ok) {
        toast.success(
          action === "call" ? `Calling ${payload.to}…` : `Test ${action.toUpperCase()} sent to ${payload.to}`,
        );
        if (action === "call") {
          try {
            window.localStorage.setItem(OPERATOR_PHONE_KEY, payload.to);
          } catch {
            /* ignore */
          }
        }
      } else {
        toast.error(d.error ?? "Failed");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Test everything</CardTitle>
        <CardDescription>Verify your Twilio setup with real, one-off sends. Charges apply per Twilio&apos;s rates.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => run("connection")} disabled={busy !== null}>
            {busy === "connection" ? <LoaderCircleIcon className="size-4 animate-spin" /> : <RefreshCwIcon className="size-4" />}
            Test connection
          </Button>
          {conn ? (
            <span
              className={`inline-flex items-center gap-1 text-xs ${conn.ok ? "text-emerald-600" : "text-rose-600"}`}
            >
              {conn.ok ? <CircleCheckIcon className="size-4" /> : <CircleAlertIcon className="size-4" />}
              {conn.message}
            </span>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Send a test SMS / WhatsApp to" hint="A phone you control, international format (+44…)">
            <div className="flex gap-2">
              <Input value={to} placeholder="+44 7700 900123" onChange={(e) => setTo(e.target.value)} type="tel" />
              <Button size="sm" variant="outline" onClick={() => run("sms", { to: to.trim() })} disabled={busy !== null || !to.trim()}>
                {busy === "sms" ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SendIcon className="size-4" />}
                SMS
              </Button>
              <Button size="sm" variant="outline" onClick={() => run("whatsapp", { to: to.trim() })} disabled={busy !== null || !to.trim()}>
                {busy === "whatsapp" ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SendIcon className="size-4" />}
                WhatsApp
              </Button>
            </div>
          </Field>
          <Field label="Place a test call to" hint="Rings your phone and plays a short confirmation (no client, no recording)">
            <div className="flex gap-2">
              <Input value={callTo} placeholder="+44 7700 900456" onChange={(e) => setCallTo(e.target.value)} type="tel" />
              <Button size="sm" variant="outline" onClick={() => run("call", { to: callTo.trim() })} disabled={busy !== null || !callTo.trim()}>
                {busy === "call" ? <LoaderCircleIcon className="size-4 animate-spin" /> : <PhoneIcon className="size-4" />}
                Call
              </Button>
            </div>
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">
          WhatsApp only delivers to a recipient who has messaged you in the last 24 hours or joined your Twilio sandbox —
          otherwise Twilio requires a pre-approved template and the test will report that.
        </p>
      </CardContent>
    </Card>
  );
}

export function NumbersCard() {
  const [numbers, setNumbers] = useState<TwilioNumberView[] | null>(null);
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/twilio/numbers");
      const d = (await res.json().catch(() => ({}))) as { numbers?: TwilioNumberView[]; error?: string };
      if (!res.ok) throw new Error(d.error ?? "Could not load numbers");
      setNumbers(d.numbers ?? []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load numbers");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your Twilio numbers</CardTitle>
        <CardDescription>The phone numbers on your Twilio account and what each can do.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button size="sm" variant="outline" onClick={load} disabled={loading}>
          {loading ? <LoaderCircleIcon className="size-4 animate-spin" /> : <RefreshCwIcon className="size-4" />}
          {numbers ? "Refresh" : "Show my numbers"}
        </Button>
        {numbers ? (
          numbers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No numbers on this account yet.</p>
          ) : (
            <ul className="divide-y divide-border/60 rounded-md border">
              {numbers.map((n) => (
                <li key={n.phoneNumber} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <span className="font-mono">{n.phoneNumber}</span>
                  {n.friendlyName && n.friendlyName !== n.phoneNumber ? (
                    <span className="text-xs text-muted-foreground">{n.friendlyName}</span>
                  ) : null}
                  <span className="ml-auto flex gap-1">
                    {n.voice ? <Cap>Voice</Cap> : null}
                    {n.sms ? <Cap>SMS</Cap> : null}
                    {n.mms ? <Cap>MMS</Cap> : null}
                  </span>
                </li>
              ))}
            </ul>
          )
        ) : null}
      </CardContent>
    </Card>
  );
}

function Cap({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full border border-primary/20 bg-primary/5 px-2 py-0.5 text-xs text-primary">
      {children}
    </span>
  );
}
