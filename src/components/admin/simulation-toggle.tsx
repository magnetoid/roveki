"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiFlaskLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { TONE_TEXT, TONE_TINT } from "@/components/briefing/tone";

/**
 * Global Simulation (developer) mode switch — when ON, every outbound send (SMS,
 * WhatsApp, Telegram, email, web push, calls) is simulated: nothing leaves the
 * app, but sends still log so everything behaves normally for testing.
 * Optimistic; reverts on error.
 *
 * It is a compact header control rather than the full-width card it used to be.
 * The card spent four lines explaining developer mode to an admin who is on the
 * Super Admin page precisely because they already know what it is; the state —
 * on or off — is the part that has to be legible at a glance, and the long
 * version now rides along as the control's title. The screen that shows this
 * also raises a warning notice while the switch is on, which is where the
 * consequence belongs: next to the numbers it affects, not next to the switch.
 *
 * THE AMBER TINT FOLLOWS `enabled`, and only `enabled`. Amber is this app's
 * warning tone and here it means exactly one thing: sends are being swallowed.
 * A permanently-amber box would train an admin to ignore the one state that
 * matters.
 */
export const SIMULATION_EXPLAINER =
  "Developer mode: when on, every outbound send — SMS, WhatsApp, Telegram, email, web push and calls — is " +
  "simulated. Nothing leaves the app, but messages still log and the UI behaves as if sent, so flows can be " +
  "tested safely. WooCommerce and Omnisend reads are unaffected, so every figure on this page stays real.";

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
      title={SIMULATION_EXPLAINER}
      className={cn("flex items-center gap-3 rounded-[9px] border px-3 py-2", on ? TONE_TINT.warn : "bg-card")}
    >
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-[7px]",
          on ? "bg-amber-500 text-white" : "bg-muted text-muted-foreground",
        )}
        aria-hidden
      >
        <RiFlaskLine className="size-3.5" />
      </span>
      <div className="min-w-0">
        <div className={cn("text-[12px] font-black", on ? TONE_TEXT.warn : "text-foreground")}>Simulation mode</div>
        {/* The truthful state line. Simulation blocks OUTBOUND SENDS only —
            every figure on screen, and the store reads behind them, stay live. */}
        <div className="text-[11px] leading-[1.35] text-muted-foreground">
          {on ? "outbound sends blocked · store reads unaffected" : "outbound sends are live"}
        </div>
      </div>
      <Switch
        checked={on}
        aria-label={on ? "Turn simulation mode off" : "Turn simulation mode on"}
        onCheckedChange={toggle}
        disabled={busy}
        // Amber, not primary: this is a warning-state toggle (sends are blocked).
        className="data-checked:bg-amber-500"
      />
    </div>
  );
}
