"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Editable monthly-cost estimates per service. Estimates, not bills — most
 * providers expose no billing API the app can read (Twilio is the exception,
 * shown live next to this table). */
export function ServiceCostsEditor({
  services,
  initial,
}: {
  services: { id: string; name: string }[];
  initial: Record<string, number>;
}) {
  const router = useRouter();
  const [costs, setCosts] = useState<Record<string, string>>(
    Object.fromEntries(services.map((s) => [s.id, initial[s.id] != null ? String(initial[s.id]) : ""])),
  );
  const [saving, setSaving] = useState(false);

  const total = services.reduce((a, s) => a + (Number(costs[s.id]) > 0 ? Number(costs[s.id]) : 0), 0);

  async function save() {
    setSaving(true);
    try {
      const payload: Record<string, number> = {};
      for (const [id, v] of Object.entries(costs)) {
        const n = Number(v);
        if (v.trim() !== "" && Number.isFinite(n) && n > 0) payload[id] = n;
      }
      const res = await fetch("/api/admin/server-costs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ costs: payload }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(d.error ?? "Couldn't save cost estimates.");
        return;
      }
      toast.success("Cost estimates saved.");
      router.refresh();
    } catch {
      toast.error("Network error — please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {services.map((s) => (
          <Label key={s.id} className="flex items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2 text-sm">
            <span className="min-w-0 truncate">{s.name}</span>
            <span className="flex items-center gap-1 text-muted-foreground">
              £
              <Input
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={costs[s.id] ?? ""}
                onChange={(e) => setCosts((c) => ({ ...c, [s.id]: e.target.value }))}
                placeholder="0"
                className="h-8.5 w-24 text-right tabular-nums"
              />
              /mo
            </span>
          </Label>
        ))}
      </div>
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">
          Estimated total: <span className="font-medium tabular-nums text-foreground">£{total.toFixed(2)}/month</span>
        </div>
        <Button onClick={save} disabled={saving} size="sm">
          {saving ? "Saving…" : "Save estimates"}
        </Button>
      </div>
    </div>
  );
}
