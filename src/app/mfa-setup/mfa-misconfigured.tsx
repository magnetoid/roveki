"use client";

import { useRouter } from "next/navigation";
import { RiLogoutBoxRLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { AUTH_CONTROL, AUTH_CTA, AuthCard, type BrandIdentity } from "@/components/auth/auth-card";

/**
 * Stable terminal screen for the (rare) case where the edge's MFA policy is
 * stricter than the database's — the proxy sent a not-enrolled user here, but the
 * DB doesn't actually require 2FA (so we can't offer enrollment and mustn't bounce
 * back to "/", which would loop). We render a page with real controls instead of
 * an ERR_TOO_MANY_REDIRECTS: "Try again" (works once Edge Config reconciles) and
 * "Sign out". The server has already best-effort re-synced Edge Config to the DB.
 */
export function MfaMisconfigured({ brand = null }: { brand?: BrandIdentity | null }) {
  const router = useRouter();

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  return (
    <AuthCard
      brand={brand}
      title="Two-factor setup unavailable"
      description="This workspace's two-factor settings are mid-update. Try again in a moment — if it doesn't clear, ask an admin to review the two-factor policy."
    >
      <div className="flex flex-col gap-2">
        <Button className={AUTH_CTA} onClick={() => router.replace("/")}>
          Try again
        </Button>
        <Button variant="outline" className={AUTH_CONTROL} onClick={signOut}>
          <RiLogoutBoxRLine className="size-4" /> Sign out
        </Button>
      </div>
    </AuthCard>
  );
}
