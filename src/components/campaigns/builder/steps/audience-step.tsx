"use client";

import { channelMeta } from "@/lib/channels";
import type { CampaignChannel } from "@/lib/campaigns/types";
import { Section, IssueList } from "../section";

export type SegmentOpt = { id: number; name: string; memberCount: number; mode?: string | null };

export function AudienceStep({
  isResend,
  segments,
  segmentId,
  channel,
  estimate,
  issues,
  onPick,
}: {
  isResend: boolean;
  segments: SegmentOpt[];
  segmentId: number | null;
  channel: CampaignChannel;
  estimate: { total: number; reachable: number } | null;
  issues?: string[];
  onPick: (id: number | null, name: string | null) => void;
}) {
  return (
    <Section title="Who receives this" hint="Pick the segment this broadcast goes to. We only count people reachable on this channel who haven't opted out.">
      {isResend ? (
        <div className="rounded-lg border bg-muted/30 p-4 text-sm">
          <div className="font-medium">Non-openers of a previous campaign</div>
          <p className="mt-1 text-muted-foreground">
            This resend targets everyone who didn&rsquo;t open the source campaign. The audience is locked.
          </p>
        </div>
      ) : (
        <>
          <label className="block text-sm font-medium">Audience</label>
          <select
            value={segmentId ?? ""}
            onChange={(e) => {
              const v = e.target.value ? Number(e.target.value) : null;
              onPick(v, segments.find((s) => s.id === v)?.name ?? null);
            }}
            className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">Choose a list or segment…</option>
            {segments.some((s) => s.mode === "manual") ? (
              <optgroup label="Lists (hand-picked)">
                {segments.filter((s) => s.mode === "manual").map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.memberCount})
                  </option>
                ))}
              </optgroup>
            ) : null}
            <optgroup label="Smart segments">
              {segments.filter((s) => s.mode !== "manual").map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.memberCount})
                </option>
              ))}
            </optgroup>
          </select>
          {estimate ? (
            <div className="rounded-lg border bg-muted/30 p-3 text-sm">
              <span className="font-semibold tabular-nums">{estimate.reachable}</span> reachable on {channelMeta(channel).label}
              <span className="text-muted-foreground"> of {estimate.total} in the segment</span>
            </div>
          ) : segmentId ? (
            <p className="text-xs text-muted-foreground">Estimating reachable audience…</p>
          ) : null}
          <IssueList issues={issues} />
        </>
      )}
    </Section>
  );
}
