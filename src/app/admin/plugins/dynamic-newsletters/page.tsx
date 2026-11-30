import Link from "next/link";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { getDynamicNewsletterSettings, isMedusaConfigured, isWooConfigured } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";
import { listStoreCategories } from "@/lib/dynamic-newsletters/categories";
import { PluginToggle } from "@/components/admin/plugin-toggle";
import { DynamicNewslettersPluginForm } from "@/components/admin/dynamic-newsletters-plugin-form";

export const dynamic = "force-dynamic";

/** The plugin's own setup page. It opens while the plugin is off, because the
 * link pattern is set here before the plugin is switched on. */
export default async function DynamicNewslettersPluginPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Super Admin is restricted to admin users.
      </div>
    );
  }

  const [enabled, settings, categories, woo, medusa] = await Promise.all([
    isPluginEnabled("dynamic-newsletters"),
    getDynamicNewsletterSettings(),
    listStoreCategories(),
    isWooConfigured(),
    isMedusaConfigured(),
  ]);
  const status = !woo && !medusa
    ? { ok: false, text: "No store connected yet — books come from the store's catalogue." }
    : medusa && !settings.shopLinkPattern
      ? { ok: false, text: "Add the shop link pattern below, or Medusa books will go out without a link." }
      : { ok: true, text: "Ready" };

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Dynamic newsletters
            {enabled ? (
              <Badge variant="outline" className="border-emerald-500 text-2xs text-emerald-600">on</Badge>
            ) : (
              <Badge variant="outline" className="text-2xs">off</Badge>
            )}
          </span>
        }
        description={<Link href="/admin/plugins" className="hover:underline">← All plugins</Link>}
      >
        <PluginToggle id="dynamic-newsletters" enabled={enabled} label="Dynamic newsletters" />
      </PageHeader>

      <div className="rounded-xl border bg-card p-4 text-sm">
        <span className="text-muted-foreground">Marketing · </span>
        <span className={"font-medium " + (status.ok ? "text-emerald-600" : "text-amber-600")}>{status.text}</span>
        {!enabled ? <span className="text-muted-foreground"> · plugin is off</span> : null}
      </div>

      <div className="rounded-xl border bg-card p-4 text-sm">
        <p className="text-muted-foreground">
          Adds a &ldquo;Books for this reader&rdquo; block to the campaign email designer. You pick up to 12 books;
          each reader gets 3 they don&rsquo;t already own, in your order, then best-sellers they don&rsquo;t own. A
          book bought in one format counts as owned in every format.
        </p>
        {medusa ? (
          <p className="mt-2 text-muted-foreground">
            Medusa book covers come in with the product sync. Products synced before this plugin was added have no
            cover yet: run{" "}
            <Link href="/settings/data" className="font-medium text-foreground hover:underline">
              Settings → Data → Full sync + rebuild
            </Link>{" "}
            once. Until then, and for any book without a cover, the email shows a plain stand-in cover.
          </p>
        ) : null}
      </div>

      <div className="rounded-xl border bg-card p-4">
        <h2 className="mb-3 text-sm font-medium">Settings</h2>
        <DynamicNewslettersPluginForm
          shopLinkPattern={settings.shopLinkPattern}
          fillCategoryIds={settings.fillCategoryIds}
          categories={categories}
        />
      </div>
    </div>
  );
}
