import { getBranding } from "@/lib/settings";
import { ResetForm } from "./reset-form";

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const [branding, sp] = await Promise.all([getBranding(), searchParams]);
  return (
    <ResetForm
      token={sp.token ?? null}
      brandName={branding.brandName}
      brandLogo={branding.brandLogo}
      brandLogoDark={branding.brandLogoDark}
    />
  );
}
