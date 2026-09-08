import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { OpportunitiesPanel } from "@/components/customers/opportunities-panel";
import type { Opportunity } from "@/lib/crm/opportunities";

export function OpportunitiesCard({ opportunities }: { opportunities: Opportunity[] }) {
  return opportunities.length > 0 ? (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle className="text-base">Opportunities &amp; prompts</CardTitle>
      </CardHeader>
      <CardContent>
        <OpportunitiesPanel opportunities={opportunities} />
      </CardContent>
    </Card>
  ) : null;
}
