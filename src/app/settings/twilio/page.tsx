import { requirePageUser } from "@/lib/session";
import { getCredentials, getVoiceSettings } from "@/lib/settings";
import { PageHeader } from "@/components/page-header";
import { TwilioSettings } from "@/components/settings/twilio-settings";

export const dynamic = "force-dynamic";

export default async function TwilioSettingsPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        You need an admin role to manage Twilio settings.
      </div>
    );
  }
  const [c, voice] = await Promise.all([getCredentials(), getVoiceSettings()]);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Twilio"
        description="SMS, WhatsApp and voice calls in one place. Set your credentials and call options, then test each channel with a real message or call."
      />
      <TwilioSettings
        initial={{
          hasAccountSid: !!c.twilioAccountSid,
          hasAuthToken: !!c.twilioAuthToken,
          hasWebhookSecret: !!c.inboundWebhookSecret,
          smsFrom: c.twilioSmsFrom ?? "",
          whatsappFrom: c.twilioWhatsappFrom ?? "",
          messagingServiceSid: c.twilioMessagingServiceSid ?? "",
          voiceFrom: c.twilioVoiceFrom ?? "",
          apiKeySid: c.twilioApiKeySid ?? "",
          twimlAppSid: c.twilioTwimlAppSid ?? "",
          hasApiKeySecret: !!c.twilioApiKeySecret,
        }}
        voice={voice}
      />
    </div>
  );
}
