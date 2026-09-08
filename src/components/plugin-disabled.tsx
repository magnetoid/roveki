import Link from "next/link";
import { PageHeader } from "@/components/page-header";

/** Shown in place of a feature whose plugin is turned off (ADR 0014). */
export function PluginDisabled({ title, name }: { title: string; name: string }) {
  return (
    <div>
      <PageHeader title={title} />
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        The <strong>{name}</strong> plugin is turned off. Enable it in{" "}
        <Link href="/admin/plugins" className="text-primary hover:underline">
          Super Admin → Plugins
        </Link>{" "}
        to use this feature.
      </div>
    </div>
  );
}
