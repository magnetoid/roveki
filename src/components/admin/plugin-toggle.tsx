"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

/** On/off switch for a plugin (Super Admin → Plugins). Optimistic, reverts on error. */
export function PluginToggle({ id, enabled, label, disabled }: { id: string; enabled: boolean; label?: string; disabled?: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function toggle() {
    const next = !on;
    setBusy(true);
    setOn(next);
    try {
      const res = await fetch("/api/admin/plugins", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, enabled: next }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Failed");
      toast.success(next ? `${label ?? "Plugin"} enabled` : `${label ?? "Plugin"} disabled`);
      router.refresh();
    } catch (e) {
      setOn(!next);
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <Switch
      checked={on}
      aria-label={on ? "Disable plugin" : "Enable plugin"}
      onCheckedChange={() => setConfirming(true)}
      disabled={busy || disabled}
    />
    <ConfirmDialog
      open={confirming}
      title={on ? `Disable ${label ?? "this plugin"}?` : `Enable ${label ?? "this plugin"}?`}
      description={
        on
          ? "This turns the feature off for everyone in the workspace."
          : "This turns the feature on across the workspace."
      }
      confirmLabel={on ? "Disable" : "Enable"}
      destructive={on}
      onConfirm={toggle}
      onClose={() => setConfirming(false)}
    />
    </>
  );
}
