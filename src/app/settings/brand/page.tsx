import { requirePageUser } from "@/lib/session";
import { getBrandProfile } from "@/lib/brand";
import { getBranding } from "@/lib/settings";
import { PageHeader } from "@/components/page-header";
import { BrandForm } from "@/components/settings/brand-form";
import { BrandAssets } from "@/components/settings/brand-assets";
import { DashboardLogosForm } from "@/components/settings/dashboard-logos-form";

export const dynamic = "force-dynamic";

export default async function BrandPage() {
  const me = await requirePageUser();
  if ((me.role !== "admin" && me.role !== "manager")) {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Brand settings are restricted to admin and manager users.
      </div>
    );
  }

  const [profile, branding] = await Promise.all([getBrandProfile(), getBranding()]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Brand"
        description="Your brand story, voice and assets — every AI-drafted message is written in this voice."
      />
      {/* The dashboard logo writes white-label branding (admin-only endpoint), so
          only offer it to admins here; managers still get the voice + assets below. */}
      {me.role === "admin" ? (
        <DashboardLogosForm initialLogo={branding.brandLogo} initialLogoDark={branding.brandLogoDark} />
      ) : null}
      <BrandForm initial={profile} />
      <BrandAssets />
    </div>
  );
}
