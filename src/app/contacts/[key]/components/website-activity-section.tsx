import type { ComponentProps } from "react";
import { CollapsibleSection } from "@/components/dashboard/collapsible-section";
import { WebsiteActivityPanel } from "@/components/customers/website-activity-panel";

type Events = ComponentProps<typeof WebsiteActivityPanel>["events"];

export function WebsiteActivitySection({ events }: { events: Events }) {
  return (
    <CollapsibleSection title="Website activity">
      <p className="mb-3 text-sm text-muted-foreground">
        Recent on-site behaviour captured by the tracking snippet — page &amp; product views, cart, checkout and popup interactions.
      </p>
      <WebsiteActivityPanel events={events} />
    </CollapsibleSection>
  );
}
