"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ShieldCheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

type Policy = "off" | "optional" | "required";

const OPTIONS: { value: Policy; label: string; hint: string }[] = [
  { value: "off", label: "Off", hint: "Two-factor is disabled for everyone. Enrolled users aren't asked for a code." },
  { value: "optional", label: "Optional", hint: "Each person can turn two-factor on for their own account. (Default.)" },
  { value: "required", label: "Required", hint: "Everyone must set up two-factor before they can use the app." },
];

/** Super-admin control for the workspace two-factor policy. Optimistic; reverts on error. */
export function MfaPolicyControl({ policy }: { policy: Policy }) {
  const router = useRouter();
  const [value, setValue] = useState<Policy>(policy);
  const [busy, setBusy] = useState(false);
  const [confirmPolicy, setConfirmPolicy] = useState<Policy | null>(null);

  async function choose(next: Policy) {
    if (next === value || busy) return;
    const prev = value;
    setValue(next);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/mfa-policy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ policy: next }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Failed");
      toast.success(
        next === "required"
          ? "Two-factor is now required for everyone"
          : next === "off"
            ? "Two-factor is turned off"
            : "Two-factor is optional",
      );
      router.refresh();
    } catch (e) {
      setValue(prev);
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center gap-2">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <ShieldCheckIcon className="size-5" />
        </span>
        <div>
          <div className="font-medium">Two-factor authentication</div>
          <p className="text-sm text-muted-foreground">Workspace policy for authenticator-app sign-in codes.</p>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            disabled={busy}
            onClick={() => { if (o.value !== value) setConfirmPolicy(o.value); }}
            aria-pressed={value === o.value}
            className={cn(
              "rounded-xl border p-3 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60",
              value === o.value ? "border-primary bg-primary/5" : "hover:bg-muted/50",
            )}
          >
            <div className="text-sm font-medium">{o.label}</div>
            <p className="mt-0.5 text-xs text-muted-foreground">{o.hint}</p>
          </button>
        ))}
      </div>

      <ConfirmDialog
        open={confirmPolicy !== null}
        title="Change the two-factor policy?"
        description={
          confirmPolicy === "required"
            ? "Everyone will be required to set up two-factor before they can use the app."
            : confirmPolicy === "off"
              ? "Two-factor will be turned off for the whole workspace."
              : "Each person will be able to choose whether to use two-factor."
        }
        confirmLabel="Change policy"
        onConfirm={async () => {
          if (confirmPolicy) await choose(confirmPolicy);
        }}
        onClose={() => setConfirmPolicy(null)}
      />
    </div>
  );
}
