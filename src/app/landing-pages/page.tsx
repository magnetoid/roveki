import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/tremor/stat";
import { LandingPagesList } from "@/components/landing/landing-pages-list";
import { listLandingPages, landingKpis } from "@/lib/landing/store";
import { publicBaseUrl } from "@/lib/settings";
import { formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function LandingPagesPage() {
  if (!(await isPluginEnabled("landing-pages"))) return <PluginDisabled title="Landing pages" name="Landing pages" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Landing pages" min="sales" />;

  const [pages, kpis, base] = await Promise.all([listLandingPages(), landingKpis(), publicBaseUrl()]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Landing pages"
        description="Build pages with a drag-and-drop editor, publish them at a public URL, and capture leads straight into your contacts."
      />
      <div className="dc-stagger grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="Published" value={formatNumber(kpis.published)} accentClass="before:bg-emerald-500" />
        <StatCard label="Total views" value={formatNumber(kpis.totalViews)} accentClass="before:bg-sky-500" />
        <StatCard label="Leads captured" value={formatNumber(kpis.totalSubmissions)} accentClass="before:bg-primary" />
      </div>
      <LandingPagesList
        publicBase={base}
        canManage={atLeastRole(me.role, "manager")}
        initial={pages.map((p) => ({
          id: p.id,
          name: p.name,
          slug: p.slug,
          status: p.status,
          viewCount: p.viewCount,
          submissionCount: p.submissionCount,
          hasDesign: Boolean(p.html.trim()),
          updatedAt: p.updatedAt?.toISOString() ?? null,
        }))}
      />
    </div>
  );
}
