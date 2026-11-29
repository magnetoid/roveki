"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CloudIcon, LoaderCircleIcon, SaveIcon, SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface AiKeysStatus {
  aiProvider: string; // "anthropic" | "vercel"
  anthropicApiKey: string | null; // masked
  anthropicFromEnv: boolean;
  aiSummaryModel: string | null;
  aiGatewayApiKey: string | null; // masked
  aiGatewayConfigured: boolean;
}

function ProviderButton({
  active,
  onClick,
  icon,
  title,
  subtitle,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-col items-start gap-0.5 rounded-md border p-3 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
        active ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
      )}
    >
      <span className="flex items-center gap-1.5 text-sm font-medium">
        {icon}
        {title}
      </span>
      <span className="text-xs text-muted-foreground">{subtitle}</span>
    </button>
  );
}

export function AiKeysForm({ initial }: { initial: AiKeysStatus }) {
  const router = useRouter();
  const [provider, setProvider] = useState(initial.aiProvider === "vercel" ? "vercel" : "anthropic");
  const [anthropicApiKey, setAnthropicApiKey] = useState("");
  const [gatewayApiKey, setGatewayApiKey] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const body: Record<string, string> = { aiProvider: provider };
      if (anthropicApiKey) body.anthropicApiKey = anthropicApiKey;
      if (gatewayApiKey) body.aiGatewayApiKey = gatewayApiKey;

      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? "Save failed");
      }
      toast.success("AI settings saved", { description: "Used by customer AI summaries." });
      setAnthropicApiKey("");
      setGatewayApiKey("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">AI provider</CardTitle>
        <CardDescription>
          Choose which backend powers customer AI summaries and next-best-action. Stored in the
          database; secrets are never shown back — leave a key blank to keep the current value.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-2">
          <ProviderButton
            active={provider === "anthropic"}
            onClick={() => setProvider("anthropic")}
            icon={<SparklesIcon className="size-4 text-primary" />}
            title="Anthropic"
            subtitle="Direct API key"
          />
          <ProviderButton
            active={provider === "vercel"}
            onClick={() => setProvider("vercel")}
            icon={<CloudIcon className="size-4 text-primary" />}
            title="Vercel AI Gateway"
            subtitle="OIDC / gateway key"
          />
        </div>

        {provider === "anthropic" ? (
          <div className="grid gap-1.5">
            <Label htmlFor="anthropic-key">Anthropic API key</Label>
            <Input
              id="anthropic-key"
              type="password"
              value={anthropicApiKey}
              placeholder={initial.anthropicApiKey ? "••••••••••••" : "sk-ant-…"}
              onChange={(e) => setAnthropicApiKey(e.target.value)}
              className="font-mono text-sm"
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              {initial.anthropicApiKey
                ? `Current: ${initial.anthropicApiKey}${initial.anthropicFromEnv ? " · from environment" : ""}`
                : "Not set · get a key at console.anthropic.com"}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              {initial.aiGatewayConfigured
                ? "Gateway ready — a gateway key is set."
                : "Not ready. Set a gateway key below (or AI_GATEWAY_API_KEY in the environment)."}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="gw-key">AI Gateway API key (optional)</Label>
              <Input
                id="gw-key"
                type="password"
                value={gatewayApiKey}
                placeholder={initial.aiGatewayApiKey ? "••••••••••••" : "AI Gateway API key"}
                onChange={(e) => setGatewayApiKey(e.target.value)}
                className="font-mono text-sm"
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">
                {initial.aiGatewayApiKey
                  ? `Current: ${initial.aiGatewayApiKey}`
                  : "Not set"}
              </p>
            </div>
          </div>
        )}

        <Button onClick={save} disabled={saving}>
          {saving ? <LoaderCircleIcon className="animate-spin" /> : <SaveIcon />} Save AI settings
        </Button>
      </CardContent>
    </Card>
  );
}
