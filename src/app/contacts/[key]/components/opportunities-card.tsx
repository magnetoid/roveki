import { RailCard } from "@/components/briefing/notices";
import { OpportunitiesPanel } from "@/components/customers/opportunities-panel";
import type { Opportunity } from "@/lib/crm/opportunities";

/**
 * The rail's Opportunities card. Renders even when the list is empty — "nothing
 * outstanding" is an answer, and a card that vanishes leaves the reader unsure
 * whether it was checked.
 */
export function OpportunitiesCard({ opportunities }: { opportunities: Opportunity[] }) {
  return (
    <RailCard
      eyebrow="Opportunities"
      meta={opportunities.length > 0 ? `${opportunities.length} prompt${opportunities.length === 1 ? "" : "s"}` : undefined}
    >
      <OpportunitiesPanel opportunities={opportunities} />
    </RailCard>
  );
}
