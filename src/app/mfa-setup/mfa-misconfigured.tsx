"use client";

import { useRouter } from "next/navigation";
import { RiShieldCheckLine, RiLogoutBoxRLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/**
 * Stable terminal screen for the (rare) case where the edge's MFA policy is
 * stricter than the database's — the proxy sent a not-enrolled user here, but the
 * DB doesn't actually require 2FA (so we can't offer enrollment and mustn't bounce
 * back to "/", which would loop). We render a page with real controls instead of
 * an ERR_TOO_MANY_REDIRECTS: "Try again" (works once Edge Config reconciles) and
 * "Sign out". The server has already best-effort re-synced Edge Config to the DB.
 */
export function MfaMisconfigured() {
  const router = useRouter();

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6">
        <div className="flex items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-lg bg-amber-500 text-white">
            <RiShieldCheckLine className="size-5" />
          </span>
          <h1 className="font-heading text-lg font-semibold">Two-factor setup unavailable</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          This workspace&apos;s two-factor settings are being updated. If this doesn&apos;t clear in a moment, ask
          an admin to review the two-factor policy.
        </p>
        <div className="flex gap-2">
          <Button className="flex-1" onClick={() => router.replace("/")}>
            Try again
          </Button>
          <Button variant="outline" onClick={signOut}>
            <RiLogoutBoxRLine className="size-4" /> Sign out
          </Button>
        </div>
      </div>
    </div>
  );
}
