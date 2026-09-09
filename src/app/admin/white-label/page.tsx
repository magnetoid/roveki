import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { getBranding } from "@/lib/settings";
import { PageHeader } from "@/components/page-header";
import { WhiteLabelForm } from "@/components/admin/white-label-form";

export const dynamic = "force-dynamic";

export default async function WhiteLabelPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") redirect("/");

  const branding = await getBranding();
  return (
    <div className="space-y-6">
      <PageHeader
        title="White-label"
        description="Brand this workspace as your own — the name, logo, favicon and accent colour replace the Roveki CRM defaults across the app, the login screen and the browser tab. Your custom domain lives in Project settings → Domain."
      />
      <WhiteLabelForm initial={branding} />
    </div>
  );
}
