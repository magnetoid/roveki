import type { ComponentProps } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { DealsPanel } from "@/components/customers/deals-panel";

type Deals = ComponentProps<typeof DealsPanel>["deals"];

export function DealsCard({
  dealsOn,
  customerKey,
  deals,
  currency,
}: {
  dealsOn: boolean;
  customerKey: string;
  deals: Deals;
  currency: string;
}) {
  return dealsOn ? (
    <Card id="deals" className="mt-4 scroll-mt-20">
      <CardContent className="pt-6">
        <DealsPanel customerKey={customerKey} deals={deals} currency={currency} />
      </CardContent>
    </Card>
  ) : null;
}
