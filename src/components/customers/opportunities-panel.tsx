import { DotList } from "@/components/briefing/rows";
import type { Tone } from "@/components/briefing/tone";
import type { Opportunity, OppLevel } from "@/lib/crm/opportunities";

/** The rule engine's three levels in the shared tone vocabulary. */
const LEVEL_TONE: Record<OppLevel, Tone> = { high: "risk", medium: "warn", info: "info" };

/**
 * The deterministic commercial prompts for one contact, as a rail list.
 *
 * Was a stack of 24px-icon rows sized for a full-width card; in a 320px rail
 * that treatment spent more pixels on icons than on the prompts. The dot carries
 * the level, the bold line carries the claim, and the muted line carries what to
 * do about it — the same three facts, a third of the height.
 *
 * The list is already sorted high → medium → info by `computeOpportunities`, so
 * capping it keeps the ones that matter.
 */
export function OpportunitiesPanel({ opportunities, max = 4 }: { opportunities: Opportunity[]; max?: number }) {
  const shown = opportunities.slice(0, max);
  return (
    <DotList
      items={shown.map((o, i) => ({
        key: `${o.level}-${i}-${o.title}`,
        tone: LEVEL_TONE[o.level],
        title: o.title,
        detail: o.action,
      }))}
      empty="No outstanding prompts — this account looks healthy."
      footer={
        opportunities.length > shown.length
          ? `${opportunities.length - shown.length} more prompt${opportunities.length - shown.length === 1 ? "" : "s"} below this threshold.`
          : undefined
      }
    />
  );
}
