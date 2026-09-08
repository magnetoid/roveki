import { getTurnstileConfig, getGoogleCalendarConfig, getBranding } from "@/lib/settings";
import { LoginForm } from "./login-form";

// Reads the (publishable) Turnstile site key per-request from the credentials
// blob, so enabling/disabling the connector takes effect without a redeploy.
export const dynamic = "force-dynamic";

const ERROR_MESSAGES: Record<string, string> = {
  google_no_account: "No account matches that Google address. Ask an admin to invite you first.",
  google_off: "Sign in with Google isn't available right now.",
  google_email: "Your Google account's email isn't verified.",
  google_state: "That sign-in link expired — please try again.",
  google_exchange: "Google sign-in failed — please try again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ mfa?: string; error?: string }> }) {
  const [turnstile, google, branding, sp] = await Promise.all([
    getTurnstileConfig(),
    getGoogleCalendarConfig(),
    getBranding(),
    searchParams,
  ]);
  return (
    <LoginForm
      turnstileSiteKey={turnstile.configured ? turnstile.siteKey : null}
      googleEnabled={google.verified}
      brandName={branding.brandName}
      brandLogo={branding.brandLogo}
      brandLogoDark={branding.brandLogoDark}
      initialStage={sp.mfa === "1" ? "mfa" : "password"}
      initialError={sp.error ? (ERROR_MESSAGES[sp.error] ?? "Sign in failed.") : null}
    />
  );
}
