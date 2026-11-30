"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, SaveIcon, WandSparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";

const MODEL_PRESETS = [
  { value: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash — fast & low-cost (default, free-tier friendly)" },
  { value: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro — higher quality" },
  { value: "openai/gpt-4o-mini", label: "GPT-4o mini — low-cost" },
  { value: "anthropic/claude-haiku-4-5", label: "Claude Haiku 4.5 — premium (needs paid gateway credits)" },
  { value: "anthropic/claude-sonnet-4-6", label: "Claude Sonnet 4.6 — premium (needs paid gateway credits)" },
];

export interface AiCustomizationStatus {
  aiSummaryModel: string | null;
  aiInstructions: string | null;
  aiTemperature: string | null;
}

export function AiCustomizationForm({ initial }: { initial: AiCustomizationStatus }) {
  const router = useRouter();
  const presetMatch = MODEL_PRESETS.some((p) => p.value === initial.aiSummaryModel);
  const [modelChoice, setModelChoice] = useState(
    initial.aiSummaryModel ? (presetMatch ? initial.aiSummaryModel : "custom") : "",
  );
  const [customModel, setCustomModel] = useState(presetMatch ? "" : (initial.aiSummaryModel ?? ""));
  const [instructions, setInstructions] = useState(initial.aiInstructions ?? "");
  const [temperature, setTemperature] = useState(initial.aiTemperature ?? "");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const model = modelChoice === "custom" ? customModel.trim() : modelChoice;
      const body: Record<string, string> = {
        aiSummaryModel: model,
        aiInstructions: instructions,
        aiTemperature: temperature,
      };
      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? "Save failed");
      }
      toast.success("AI customization saved", { description: "Applies to summaries, drafts and generated content." });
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
        <CardTitle className="flex items-center gap-2 text-base">
          <WandSparklesIcon className="size-4 text-primary" /> AI customization
        </CardTitle>
        <CardDescription>
          Pick the model, train the AI with your own house instructions, and tune advanced options. Applies to
          customer summaries, drafts and generated content.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-1.5">
          <Label htmlFor="ai-model-picker">Model</Label>
          <NativeSelect
            className="w-full"
            id="ai-model-picker"
            value={modelChoice}
            onChange={(e) => setModelChoice(e.target.value)}
          >
            <NativeSelectOption value="">Default (Gemini 2.5 Flash)</NativeSelectOption>
            {MODEL_PRESETS.map((p) => (
              <NativeSelectOption key={p.value} value={p.value}>
                {p.label}
              </NativeSelectOption>
            ))}
            <NativeSelectOption value="custom">Custom…</NativeSelectOption>
          </NativeSelect>
          {modelChoice === "custom" ? (
            <Input
              value={customModel}
              onChange={(e) => setCustomModel(e.target.value)}
              placeholder="creator/model e.g. google/gemini-2.5-flash"
              className="font-mono text-sm"
              autoComplete="off"
            />
          ) : null}
          <p className="text-xs text-muted-foreground">
            Vercel AI Gateway model id (creator/model), used by summaries, generated content and the inbox
            composer. The default Gemini Flash runs on the gateway free tier; premium Claude/GPT models need
            paid gateway credits, otherwise AI features fall back to their rules output.
          </p>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="ai-instructions">Trainer — custom instructions</Label>
          <Textarea
            id="ai-instructions"
            rows={5}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="e.g. We're a UK B2B skincare & aesthetics distributor. Use concise British English. Prioritise VIP and at-risk accounts. Never invent customers or numbers."
            className="min-h-28"
          />
          <p className="text-xs text-muted-foreground">
            Injected into every AI summary and prompt to steer tone, priorities and house style.
          </p>
        </div>

        <details className="rounded-md border bg-muted/20 px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">Advanced options</summary>
          <div className="mt-3 grid gap-1.5">
            <Label htmlFor="ai-temp">Temperature</Label>
            <Input
              id="ai-temp"
              type="number"
              min="0"
              max="1"
              step="0.1"
              value={temperature}
              onChange={(e) => setTemperature(e.target.value)}
              placeholder="0.3"
              className="w-32"
            />
            <p className="text-xs text-muted-foreground">
              0 = focused/deterministic, 1 = creative. Blank uses the default (0.3).
            </p>
          </div>
        </details>

        <Button onClick={save} disabled={saving}>
          {saving ? <LoaderCircleIcon className="animate-spin" /> : <SaveIcon />} Save customization
        </Button>
      </CardContent>
    </Card>
  );
}
