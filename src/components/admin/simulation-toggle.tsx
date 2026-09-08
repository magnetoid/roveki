"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiFlaskLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";

/**
 * Global Simulation (developer) mode switch — when ON, every outbound send (SMS,
 * WhatsApp, Telegram, email, web push, calls) is simulated: nothing leaves the app,
 * but sends still log so everything behaves normally for testing. Optimistic; reverts
 * on error.
 */
export function SimulationToggle({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    const next = !on;
    setBusy(true);
    setOn(next);
    try {
      const res = await fetch("/api/admin/simulation", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Failed");
      toast.success(next ? "Simulation mode ON — sends are blocked" : "Simulation mode OFF — sends are live");
      router.refresh();
    } catch (e) {
      setOn(!next);
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={cn(
        "flex items-start justify-between gap-4 rounded-xl border p-4",
        on ? "border-amber-400/60 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10" : "bg-card",
      )}
    >
      <div className="flex gap-3">
        <span
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-lg",
            on ? "bg-amber-500 text-white" : "bg-muted text-muted-foreground",
          )}
        >
          <RiFlaskLine className="size-5" />
        </span>
        <div>
          <div className="flex items-center gap-2">
            <span className="font-semibold">Simulation mode</span>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[11px] font-medium",
                on ? "bg-amber-500 text-white" : "bg-muted text-muted-foreground",
              )}
            >
              {on ? "ON — sends blocked" : "Off — sends live"}
            </span>
          </div>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            Developer mode: when on, <strong>every</strong> outbound send — SMS, WhatsApp, Telegram, email, web push and
            calls — is simulated. Nothing actually leaves the app, but messages still log and the UI behaves as if sent, so you
            can test flows safely. WooCommerce/Omnisend reads are unaffected.
          </p>
        </div>
      </div>
      <Switch
        checked={on}
        aria-label={on ? "Turn simulation mode off" : "Turn simulation mode on"}
        onCheckedChange={toggle}
        disabled={busy}
        // Amber, not primary: this is a warning-state toggle (sends are blocked).
        className="mt-1 data-checked:bg-amber-500"
      />
    </div>
  );
}
