"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

/** Invalidates every other session for the current user (lost/stolen device),
 * keeping the current one signed in. */
export function SignOutEverywhere() {
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  function run() {
    start(async () => {
      const res = await fetch("/api/account/logout-all", { method: "POST" });
      if (res.ok) toast.success("Signed out of all other sessions");
      else toast.error("Could not sign out other sessions");
    });
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">
        Signs you out on every other browser and device. Use this if you&apos;ve lost a device or think someone else has access.
      </p>
      <Button variant="outline" disabled={pending} onClick={() => setConfirming(true)}>
        Sign out everywhere else
      </Button>
      <ConfirmDialog
        open={confirming}
        title="Sign out of all other sessions?"
        description="Every other browser and device signed in as you will be logged out immediately. This session stays active."
        confirmLabel="Sign out everywhere else"
        onConfirm={async () => {
          run();
          setConfirming(false);
        }}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}
