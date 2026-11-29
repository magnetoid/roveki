"use client";

import { FlaskConicalIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  AB_SAMPLE_MIN,
  AB_SAMPLE_MAX,
  AB_DECIDE_HOURS_MIN,
  AB_DECIDE_HOURS_MAX,
} from "@/lib/campaigns/types";
import { Section, IssueList } from "../section";

export function SubjectStep({
  subject,
  setSubject,
  saveSubject,
  abEnabled,
  setAbEnabled,
  subjectB,
  setSubjectB,
  samplePct,
  setSamplePct,
  winnerMetric,
  setWinnerMetric,
  decideAfterHours,
  setDecideAfterHours,
  saveAb,
  issues,
  resendNudge,
  aiSlot,
}: {
  subject: string;
  setSubject: (v: string) => void;
  saveSubject: () => void;
  abEnabled: boolean;
  setAbEnabled: (v: boolean) => void;
  subjectB: string;
  setSubjectB: (v: string) => void;
  samplePct: number;
  setSamplePct: (v: number) => void;
  winnerMetric: "opens" | "clicks";
  setWinnerMetric: (v: "opens" | "clicks") => void;
  decideAfterHours: number;
  setDecideAfterHours: (v: number) => void;
  saveAb: (next: { enabled: boolean } & Partial<{ subjectB: string; samplePct: number; winnerMetric: "opens" | "clicks"; decideAfterHours: number }>) => void;
  issues?: string[];
  /** Shown in resend mode when the subject still matches the original. */
  resendNudge?: string | null;
  /** AI subject-ideas affordance (rendered only when AI is configured). */
  aiSlot?: React.ReactNode;
}) {
  return (
    <Section title="Subject line" hint="The first thing people see. A/B test two versions if you like.">
      <Input
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
        onBlur={saveSubject}
        placeholder="e.g. Your April restock is ready"
      />
      {resendNudge ? (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-700 dark:text-amber-300">{resendNudge}</p>
      ) : null}
      {aiSlot}
      <div className="rounded-xl border p-3">
        <label className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-medium">
            <FlaskConicalIcon className="size-4 text-primary" /> A/B test the subject
          </span>
          <Switch
            checked={abEnabled}
            onCheckedChange={(v) => {
              setAbEnabled(v);
              saveAb({ enabled: v });
            }}
          />
        </label>
        {abEnabled ? (
          <div className="mt-3 space-y-3">
            <Input
              value={subjectB}
              onChange={(e) => setSubjectB(e.target.value)}
              onBlur={() => saveAb({ enabled: true, subjectB })}
              placeholder="Subject B — a different angle"
            />
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                Sample
                <input
                  type="number"
                  min={AB_SAMPLE_MIN}
                  max={AB_SAMPLE_MAX}
                  value={samplePct}
                  onChange={(e) => setSamplePct(Number(e.target.value))}
                  onBlur={() => saveAb({ enabled: true, samplePct })}
                  className="w-16 rounded-lg border bg-background px-2 py-1 text-sm"
                />
                %
              </label>
              <label className="flex items-center gap-2">
                Winner by
                <select
                  value={winnerMetric}
                  onChange={(e) => {
                    const v = e.target.value as "opens" | "clicks";
                    setWinnerMetric(v);
                    saveAb({ enabled: true, winnerMetric: v });
                  }}
                  className="rounded-lg border bg-background px-2 py-1 text-sm"
                >
                  <option value="opens">Opens</option>
                  <option value="clicks">Clicks</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                Decide after
                <input
                  type="number"
                  min={AB_DECIDE_HOURS_MIN}
                  max={AB_DECIDE_HOURS_MAX}
                  value={decideAfterHours}
                  onChange={(e) => setDecideAfterHours(Number(e.target.value))}
                  onBlur={() => saveAb({ enabled: true, decideAfterHours })}
                  className="w-16 rounded-lg border bg-background px-2 py-1 text-sm"
                />
                h
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              The sample splits evenly between A and B; the winner goes to everyone else.
            </p>
          </div>
        ) : null}
      </div>
      <IssueList issues={issues} />
    </Section>
  );
}
