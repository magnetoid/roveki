"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ROLES, ROLE_META, DEFAULT_MCP_ACCESS, type Role, type McpRoleAccess } from "@/lib/roles";

/** Super Admin control: which user levels may connect a personal MCP key.
 * Admin is fixed on. The workspace-wide MCP API key (Settings → API) is
 * separate and always has full access — noted below. */
export function McpRoleAccessCard({ initial }: { initial: McpRoleAccess }) {
  const [map, setMap] = useState<Record<Role, boolean>>(() => {
    const m = {} as Record<Role, boolean>;
    for (const r of ROLES) m[r] = initial[r] ?? DEFAULT_MCP_ACCESS[r];
    return m;
  });
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const toggle = (r: Role) => {
    if (r === "admin") return;
    setMap((m) => ({ ...m, [r]: !m[r] }));
  };

  async function save() {
    setSaving(true);
    try {
      const access: McpRoleAccess = {};
      for (const r of ROLES) if (r !== "admin") access[r] = map[r];
      const res = await fetch("/api/admin/mcp-access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ access }),
      });
      if (!res.ok) {
        toast.error("Couldn't save MCP access");
        return;
      }
      toast.success("MCP access saved — applies to new connections immediately");
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-heading text-14p5 font-semibold">MCP server access</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Which user levels may connect their own AI client (Claude, etc.) to this workspace with a personal MCP key.
          The workspace-wide MCP key (Settings → API) always has full access and is unaffected. Read-only mode is set in
          Settings → Account.
        </p>
      </div>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-13">
          <thead className="border-b bg-muted/40 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5">User type</th>
              <th className="px-4 py-2.5 text-right">May use MCP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {ROLES.map((r) => (
              <tr key={r} className="hover:bg-muted/20">
                <td className="px-4 py-3">
                  <div className="font-medium">{ROLE_META[r].label}</div>
                  <div className="mt-0.5 max-w-md text-xs text-muted-foreground">{ROLE_META[r].description}</div>
                </td>
                <td className="px-4 py-3 text-right">
                  <Switch
                    aria-label={`${ROLE_META[r].label} — may use MCP`}
                    checked={r === "admin" ? true : map[r]}
                    disabled={r === "admin"}
                    onCheckedChange={() => toggle(r)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button onClick={() => setConfirming(true)} disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
        <p className="max-w-2xl text-xs text-muted-foreground">
          Turning a level off immediately blocks its members&apos; personal keys from connecting (existing sessions end
          on their next request). Super Admin always has access.
        </p>
      </div>

      <ConfirmDialog
        open={confirming}
        title="Save MCP access changes?"
        description="This changes which user levels can connect a personal MCP key. It takes effect immediately for new requests."
        confirmLabel="Save"
        onConfirm={save}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}
