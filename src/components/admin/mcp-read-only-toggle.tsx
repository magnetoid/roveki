"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

/** Super-Admin control: toggle the MCP server's read-only mode. When ON, the
 * server exposes only read tools — every write tool is disabled for ALL clients
 * (personal keys and the workspace key alike). Turning writes back on is
 * confirmed, since it lets MCP clients mutate CRM data. Persists via
 * POST /api/settings/mcp (admin only, audited). */
export function McpReadOnlyToggle({ initial }: { initial: boolean }) {
  const [readOnly, setReadOnly] = useState(initial);
  const [pending, setPending] = useState<boolean | null>(null); // the value being confirmed
  const [saving, setSaving] = useState(false);

  async function apply(next: boolean) {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ readOnly: next }),
      });
      if (!res.ok) {
        toast.error("Couldn't update MCP mode");
        return;
      }
      setReadOnly(next);
      toast.success(next ? "MCP is now read-only" : "MCP write tools enabled");
    } finally {
      setSaving(false);
      setPending(null);
    }
  }

  // Enabling writes (readOnly → false) is the risky direction → confirm it.
  function onToggle(checked: boolean) {
    const nextReadOnly = !checked; // switch is "Allow writes"
    if (!nextReadOnly) setPending(false);
    else void apply(true);
  }

  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border bg-card p-4">
      <div className="min-w-0">
        <div className="text-sm font-medium">Allow write tools</div>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {readOnly
            ? "Read-only mode is ON — MCP clients can read CRM data but cannot make changes."
            : "MCP clients with write access can create and update CRM data (respecting each key's role)."}
        </p>
      </div>
      <Switch checked={!readOnly} disabled={saving} onCheckedChange={onToggle} aria-label="Allow MCP write tools" />

      <ConfirmDialog
        open={pending === false}
        title="Enable MCP write tools?"
        description="Connected MCP clients will be able to create and update CRM data (subject to each key's role). You can switch back to read-only at any time."
        confirmLabel="Enable writes"
        onConfirm={() => apply(false)}
        onClose={() => setPending(null)}
      />
    </div>
  );
}
