import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { getMfaPolicy } from "@/lib/settings";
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

  const policy = await getMfaPolicy();
  if (policy === "required") return <MfaRequiredGate />;

  // Not enrolled, yet the proxy sent us here → the edge's policy is stricter than
  // the DB (a stale Edge Config mirror). Reconcile it to DB truth (best-effort —
  // no-op without a Vercel API token) and show a stable screen with real controls
  // rather than bouncing to "/" and looping.
  await syncMfaPolicyToEdge(policy);
  return <MfaMisconfigured />;
}
