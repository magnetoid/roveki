import type { ComponentProps } from "react";
import { CollapsibleSection } from "@/components/dashboard/collapsible-section";
import { OmnisendPanel } from "@/components/customers/omnisend-panel";

type OmnisendProps = ComponentProps<typeof OmnisendPanel>;

export function OmnisendSection({
  omnisend,
  band,
}: {
  omnisend: OmnisendProps["omnisend"];
  band: OmnisendProps["band"];
}) {
  return (
    <CollapsibleSection title="Email marketing (Omnisend)">
      <p className="mb-3 text-sm text-muted-foreground">
        Subscription &amp; consent status, tags and segment membership synced from Omnisend. (Per-contact page views aren&apos;t available from Omnisend&apos;s API — those show in Website activity.)
      </p>
      <OmnisendPanel omnisend={omnisend} band={band} />
    </CollapsibleSection>
  );
}
