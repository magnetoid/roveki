import type { ComponentProps } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ActionHistory } from "@/components/customers/action-history";

type ActionHistoryProps = ComponentProps<typeof ActionHistory>;

export function ActivityHistoryCard({
  actionEvents,
  actionActors,
}: {
  actionEvents: ActionHistoryProps["events"];
  actionActors: ActionHistoryProps["actors"];
}) {
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-base">Activity history</CardTitle>
        <CardDescription>
          Every interaction in one place — orders, notes, tasks, deals, messages, push and key website events. Filter by type, person or date.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ActionHistory events={actionEvents} actors={actionActors} />
      </CardContent>
    </Card>
  );
}
