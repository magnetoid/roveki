import { getBranding } from "@/lib/settings";
import { APP_NAME } from "@/lib/brand";
import { ResetForm } from "./reset-form";

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const [branding, sp] = await Promise.all([getBranding(), searchParams]);
  return (
    <ResetForm
      token={sp.token ?? null}
      // Resolved server-side: APP_NAME lives in @/lib/brand, which reaches the
      // database driver and must not be pulled into the client bundle.
      displayName={branding.brandName || APP_NAME}
      brandLogo={branding.brandLogo}
      brandLogoDark={branding.brandLogoDark}
    />
  );
}
