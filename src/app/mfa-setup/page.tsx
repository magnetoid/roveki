import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { getBranding, getMfaPolicy } from "@/lib/settings";
import { APP_NAME } from "@/lib/brand";

import { MfaRequiredGate } from "@/components/users/mfa-required-gate";
import { MfaMisconfigured } from "./mfa-misconfigured";

// The dedicated enrollment surface the proxy redirects not-yet-enrolled users to
// under a "required" policy. Deliberately trivial — it fetches only the current
// user (no CRM data), so redirecting here leaks nothing the blocked page would.
//
// It must NEVER redirect a logged-in user into an edge-guarded route (e.g. "/"),
// or a stale-stricter Edge Config would bounce them straight back — an infinite
// loop. The enrolled case is safe (its cookie carries mfaEnrolled=true after the
// enable re-mint, so the edge won't bounce it); the divergence case renders a
// stable terminal screen instead of looping.
export const dynamic = "force-dynamic";

export default async function MfaSetupPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mfaEnabled) redirect("/");

  const [policy, branding] = await Promise.all([getMfaPolicy(), getBranding()]);
  // Resolved here rather than inside the client gate: APP_NAME lives in
  // @/lib/brand, which reaches the database driver.
  const brand = {
    name: branding.brandName || APP_NAME,
    logo: branding.brandLogo,
    logoDark: branding.brandLogoDark,
  };
  if (policy === "required") return <MfaRequiredGate brand={brand} />;

  // Not enrolled, yet something sent us here while the DB policy says 2FA is not
  // required. Show a stable screen with real controls rather than bouncing to
  // "/" and looping.
  return <MfaMisconfigured brand={brand} />;
}
