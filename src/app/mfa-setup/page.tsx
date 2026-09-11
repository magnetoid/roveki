import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { getBranding, getMfaPolicy } from "@/lib/settings";
import { APP_NAME } from "@/lib/brand";
import { syncMfaPolicyToEdge } from "@/lib/runtime/edge-config";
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

  // Not enrolled, yet the proxy sent us here → the edge's policy is stricter than
  // the DB (a stale Edge Config mirror). Reconcile it to DB truth (best-effort —
  // no-op without a Vercel API token) and show a stable screen with real controls
  // rather than bouncing to "/" and looping.
  await syncMfaPolicyToEdge(policy);
  return <MfaMisconfigured brand={brand} />;
}
