import type { ComponentProps } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ComplaintsPanel } from "@/components/customers/complaints-panel";
import type { ProfileOrder } from "@/lib/crm/customer-profile";

type Complaints = ComponentProps<typeof ComplaintsPanel>["complaints"];

export function ComplaintsCard({
  customerKey,
  canAssign,
  complaints,
  issues,
  currency,
}: {
  customerKey: string;
  canAssign: boolean;
  complaints: Complaints;
  issues: ProfileOrder[];
  currency: string;
}) {
  return canAssign || complaints.length > 0 || issues.length > 0 ? (
    <Card className="mt-4 border-rose-200 dark:border-rose-500/20">
      <CardHeader>
        <CardTitle className="text-base">
          Complaints &amp; issues{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({complaints.length + issues.length})
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ComplaintsPanel
          customerKey={customerKey}
          complaints={complaints}
          issues={issues}
          currency={currency}
        />
      </CardContent>
    </Card>
  ) : null;
}
