"use client";

import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { channelMeta } from "@/lib/channels";
import { CAMPAIGN_CHANNELS, type CampaignChannel } from "@/lib/campaigns/types";
import { Section, IssueList } from "../section";

export type TemplateOpt = { id: number; name: string; channel: string; subject: string | null; body: string };

export function ChannelStep({
  channel,
  channelReady,
  isResend,
  templates,
  issues,
  onPickChannel,
  onApplyTemplate,
}: {
  channel: CampaignChannel;
  channelReady: Record<CampaignChannel, boolean>;
  isResend: boolean;
  templates: TemplateOpt[];
  issues?: string[];
  onPickChannel: (c: CampaignChannel) => void;
  onApplyTemplate: (t: TemplateOpt) => void;
}) {
  const forChannel = templates.filter((t) => t.channel === channel);
  return (
    <Section title="How it's sent" hint="The channel is the sender identity — configured under Settings → Connectors.">
      <div className="grid grid-cols-3 gap-2">
        {CAMPAIGN_CHANNELS.map((c) => {
          const meta = channelMeta(c);
          const ready = channelReady[c];
          const disabled = !ready || (isResend && c !== "email");
          return (
            <button
              key={c}
              type="button"
              disabled={disabled}
              onClick={() => onPickChannel(c)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-xl border p-3 text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                channel === c ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                disabled ? "cursor-not-allowed opacity-50" : "",
              )}
              title={ready ? "" : "Not configured — set it up in Settings → Connectors"}
            >
              <meta.Icon className={cn("size-5", channel === c ? "text-primary" : meta.accent)} />
              {meta.label}
              {!ready ? <span className="text-2xs text-muted-foreground">not set up</span> : null}
            </button>
          );
        })}
      </div>
      <IssueList issues={issues} />
      {forChannel.length > 0 ? (
        <div className="mt-2">
          <Label>Start from a template</Label>
          {/* An ACTION, not a stored choice: it copies the template's content in
              and is then done. Pinned to "" so it always resets — left
              uncontrolled it kept displaying a template you'd since declined to
              load (loading now asks first when it would overwrite your work),
              and re-picking the same one fired no change event at all. */}
          <NativeSelect
            value=""
            onChange={(e) => {
              const t = templates.find((x) => x.id === Number(e.target.value));
              if (t) onApplyTemplate(t);
            }}
            className="mt-1 w-full"
          >
            <NativeSelectOption value="">Choose a template…</NativeSelectOption>
            {forChannel.map((t) => (
              <NativeSelectOption key={t.id} value={t.id}>
                {t.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      ) : null}
    </Section>
  );
}
