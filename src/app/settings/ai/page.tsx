import { requirePageUser } from "@/lib/session";
import { credentialsStatus, getCredentials } from "@/lib/settings";
import { PageHeader } from "@/components/page-header";
import { AiKeysForm } from "@/components/settings/ai-keys-form";
import { AiCustomizationForm } from "@/components/settings/ai-customization-form";

export const dynamic = "force-dynamic";

export default async function AiApisPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        You need an admin role to manage AI API keys.
      </div>
    );
  }

  const creds = await credentialsStatus();
  const full = await getCredentials();
  return (
    <div className="space-y-6">
      <PageHeader
        title="AI"
        description="Everything AI in one place — choose the model, train it with your own instructions, and set the provider keys (Anthropic or Vercel AI Gateway) it runs on. Powers customer summaries, generated content and Kaisha."
      />
      <AiCustomizationForm
        initial={{
          aiSummaryModel: full.aiSummaryModel ?? null,
          aiInstructions: full.aiInstructions ?? null,
          aiTemperature: full.aiTemperature ?? null,
        }}
      />
      <AiKeysForm
        initial={{
          aiProvider: creds.aiProvider,
          anthropicApiKey: creds.anthropicApiKey,
          anthropicFromEnv: creds.fromEnv.anthropic,
          aiSummaryModel: creds.aiSummaryModel,
          aiGatewayApiKey: creds.aiGatewayApiKey,
          aiGatewayConfigured: creds.aiGatewayConfigured,
        }}
      />
    </div>
  );
}
