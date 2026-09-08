import Link from "next/link";
import { RiArrowRightSLine, RiPlugLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { listPluginViews } from "@/lib/plugins";
import { PluginToggle } from "@/components/admin/plugin-toggle";

export const dynamic = "force-dynamic";

export default async function PluginsPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Super Admin is restricted to admin users.
      </div>
    );
  }

  const plugins = await listPluginViews();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Plugins"
        description="Modular, non-core features you can switch on or off. Configure a plugin's keys, then enable it to expose its feature across the app."
      />

      <div className="space-y-3">
        {plugins.map((p) => (
          <div key={p.id} className="flex items-start gap-4 rounded-lg border bg-card p-4">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              <RiPlugLine className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.name}</span>
                <Badge variant="outline" className="text-[10px]">{p.category}</Badge>
                {p.enabled ? (
                  <Badge variant="outline" className="border-emerald-500 text-[10px] text-emerald-600">on</Badge>
                ) : (
                  <Badge variant="outline" className="text-[10px]">off</Badge>
                )}
                {p.configured ? (
                  <Badge variant="outline" className="text-[10px]">{p.detail ?? "configured"}</Badge>
                ) : (
                  <Badge variant="outline" className="border-amber-500 text-[10px] text-amber-600">not configured</Badge>
                )}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
              {p.configHref || p.featureHref ? (
                <Link
                  href={p.configHref ?? p.featureHref ?? "#"}
                  className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline"
                >
                  {p.configHref ? "Configure" : "Open"} <RiArrowRightSLine className="size-4" />
                </Link>
              ) : null}
            </div>
            <PluginToggle id={p.id} enabled={p.enabled} label={p.name} />
          </div>
        ))}
      </div>
    </div>
  );
}
