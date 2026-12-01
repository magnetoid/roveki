import type { ComponentProps } from "react";
import Link from "next/link";
import { RailCard } from "@/components/briefing/notices";
import { DotList, FactRows, type FactRow } from "@/components/briefing/rows";
import type { Tone } from "@/components/briefing/tone";
import { ProgressCircle } from "@/components/tremor/progress-circle";
import { AiSummaryCard } from "@/components/customers/ai-summary-card";
import { ProfileAttributes } from "@/components/customers/profile-attributes";
import { TagsPanel } from "@/components/customers/tags-panel";
import { ENGAGEMENT_LABELS, type EngagementBand } from "@/lib/crm/engagement";
import { formatDate } from "@/lib/format";
import { OpportunitiesCard } from "./opportunities-card";
import { MemberSegments } from "./member-segments";
import type { Opportunity } from "@/lib/crm/opportunities";
import type { HealthScore, ProfileSummary } from "@/lib/crm/customer-profile";
import type { listCustomerSegments } from "@/lib/segments/service";
import type { listTasks } from "@/lib/crm/activity";

type TaskView = Awaited<ReturnType<typeof listTasks>>[number];
type MemberSegment = Awaited<ReturnType<typeof listCustomerSegments>>[number];
type AiInitial = ComponentProps<typeof AiSummaryCard>["initial"];

const DAY = 86_400_000;

const HEALTH_RING: Record<string, string> = {
  VIP: "text-chart-1",
  Healthy: "text-delta-up",
  "Needs attention": "text-chart-4",
  "At risk": "text-chart-4",
  Churned: "text-delta-down",
};

/** "Overdue 3 days · Ana" / "Due 14 Sep · Ana" / "No date · Ana". */
function taskDetail(t: TaskView, startOfDayMs: number): { text: string; tone: Tone } {
  const who = t.assigneeName ? ` · ${t.assigneeName}` : "";
  if (!t.dueAt) return { text: `No due date${who}`, tone: "info" };
  const due = new Date(t.dueAt).getTime();
  if (due < startOfDayMs) {
    const late = Math.max(1, Math.round((startOfDayMs - due) / DAY));
    return { text: `Overdue ${late} day${late === 1 ? "" : "s"}${who}`, tone: "risk" };
  }
  if (due < startOfDayMs + DAY) return { text: `Due today${who}`, tone: "warn" };
  return { text: `Due ${formatDate(t.dueAt)}${who}`, tone: "info" };
}

/**
 * The 320px rail: everything that is ABOUT the contact rather than a measurement
 * of them.
 *
 * These five cards were previously five full-width sections stacked between the
 * numbers, which is why the page was 28 cards long. None of them is a finding —
 * they are the standing facts you glance at while reading the findings, which is
 * exactly what a rail is for. It stacks under the main column below `lg`.
 */
export function ContactRail({
  s,
  health,
  opportunities,
  tasks,
  memberSegments,
  tags,
  band,
  customTypes,
  canAssign,
  aiSummary,
  aiOn,
  startOfDayMs,
  storeOn,
}: {
  s: ProfileSummary;
  health: HealthScore;
  opportunities: Opportunity[];
  tasks: TaskView[];
  memberSegments: MemberSegment[];
  tags: string[];
  /** null when there is no engagement signal at all — the row is then omitted. */
  band: EngagementBand | null;
  customTypes: string[];
  canAssign: boolean;
  aiSummary: AiInitial;
  aiOn: boolean;
  startOfDayMs: number;
  /** The Online store switch — RFM is a store figure. */
  storeOn: boolean;
}) {
  const open = tasks.filter((t) => t.status === "open");
  const shownTasks = open.slice(0, 3);

  const attributeRows: FactRow[] = [
    { label: "Type", value: s.customerType ?? "Not set" },
    ...(storeOn && s.rfmSegment
      ? [{ label: "RFM", value: `${s.rfmSegment} ${s.rfmScore ?? ""}`.trim(), hint: "Recency, frequency and spend, scored against the whole book." }]
      : []),
    // Omitted rather than defaulted: printing "Not engaging" for an account that
    // has simply never synced from Omnisend is the exact bug hasEngagementSignal
    // exists to prevent.
    ...(band ? [{ label: "Engagement", value: ENGAGEMENT_LABELS[band] }] : []),
    { label: "Segments", value: memberSegments.length },
  ];

  return (
    // The muted ground is the separation the design asks for: findings on the
    // page's own background, reference material on a slightly recessed one. It
    // only applies once the rail is actually a rail — stacked under the main
    // column on a phone it would just be a grey box.
    <div className="flex flex-col gap-3.5 lg:rounded-xl lg:bg-muted/40 lg:p-3">
      <RailCard eyebrow="AI summary">
        <AiSummaryCard
          // Remount when a fresh summary is saved so the card reflects it.
          key={aiSummary?.createdAt ? String(aiSummary.createdAt) : "none"}
          customerKey={s.customerKey}
          initial={aiSummary}
          configured={aiOn}
        />
      </RailCard>

      <OpportunitiesCard opportunities={opportunities} />

      <RailCard eyebrow="Tasks" meta={open.length > 0 ? `${open.length} open` : undefined}>
        <DotList
          items={shownTasks.map((t) => {
            const d = taskDetail(t, startOfDayMs);
            return { key: String(t.id), tone: d.tone, title: t.title, detail: d.text };
          })}
          empty="No open tasks for this contact."
          footer={
            <Link href="?tab=notes#tasks" className="font-medium hover:underline">
              {open.length > shownTasks.length ? `All ${open.length} tasks →` : "Add a task →"}
            </Link>
          }
        />
      </RailCard>

      {storeOn ? (
        <RailCard eyebrow="Health" meta={health.status}>
          <div className="flex items-center gap-3.5">
            <ProgressCircle value={health.score} radius={28} strokeWidth={6} colorClass={HEALTH_RING[health.status] ?? "text-chart-1"}>
              <span className="text-sm font-semibold tabular-nums">{health.score}</span>
            </ProgressCircle>
            <p className="min-w-0 flex-1 text-xs leading-[1.5] text-muted-foreground">
              Out of 100, from RFM scores and reorder timing, adjusted for margin, refunds, product variety and email
              engagement.
            </p>
          </div>
        </RailCard>
      ) : null}

      <RailCard eyebrow="Attributes">
        <div className="flex flex-col gap-3">
          <FactRows rows={attributeRows} />
          <MemberSegments memberSegments={memberSegments} />
          <ProfileAttributes
            customerKey={s.customerKey}
            customerType={s.customerType}
            whatsapp={s.whatsapp}
            agreedPricing={s.agreedPricing}
            accountStatusOverride={s.accountStatusOverride}
            computedStatus={storeOn ? s.lifecycleStage : null}
            canEdit={canAssign}
            customTypes={customTypes}
          />
          <TagsPanel customerKey={s.customerKey} tags={tags} />
        </div>
      </RailCard>
    </div>
  );
}
