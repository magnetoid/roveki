"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { VoiceSettings } from "@/lib/settings";
import {
  MasterToggleCard,
  CredentialsCard,
  VoiceOptionsCard,
  SoftphoneCard,
  TestToolsCard,
  NumbersCard,
  type TwilioStatus,
} from "@/components/settings/twilio/parts";

export type { TwilioStatus };

export function TwilioSettings({ initial, voice }: { initial: TwilioStatus; voice: VoiceSettings }) {
  const router = useRouter();

  // Credentials — secrets stay blank (blank = keep current); non-secrets prefill.
  const [accountSid, setAccountSid] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [smsFrom, setSmsFrom] = useState(initial.smsFrom);
  const [whatsappFrom, setWhatsappFrom] = useState(initial.whatsappFrom);
  const [messagingServiceSid, setMessagingServiceSid] = useState(initial.messagingServiceSid);
  const [voiceFrom, setVoiceFrom] = useState(initial.voiceFrom);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const body: Record<string, string> = {
        twilioSmsFrom: smsFrom.trim(),
        twilioWhatsappFrom: whatsappFrom.trim(),
        twilioMessagingServiceSid: messagingServiceSid.trim(),
        twilioVoiceFrom: voiceFrom.trim(),
      };
      if (accountSid.trim()) body.twilioAccountSid = accountSid.trim();
      if (authToken.trim()) body.twilioAuthToken = authToken.trim();
      if (webhookSecret.trim()) body.inboundWebhookSecret = webhookSecret.trim();
      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Save failed");
      toast.success("Twilio settings saved");
      setAccountSid("");
      setAuthToken("");
      setWebhookSecret("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <MasterToggleCard initial={voice} />
      <CredentialsCard
        initial={initial}
        state={{ accountSid, authToken, webhookSecret, smsFrom, whatsappFrom, messagingServiceSid, voiceFrom }}
        set={{ setAccountSid, setAuthToken, setWebhookSecret, setSmsFrom, setWhatsappFrom, setMessagingServiceSid, setVoiceFrom }}
        onSave={save}
        saving={saving}
      />
      <VoiceOptionsCard initial={voice} />
      <SoftphoneCard initial={initial} />
      <TestToolsCard />
      <NumbersCard />
    </div>
  );
}
