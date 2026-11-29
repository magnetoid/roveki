"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  ROLES,
  ROLE_META,
  NAV_SECTIONS,
  DEFAULT_ROLE_ACCESS,
  type Role,
  type NavSection,
  type RoleAccessOverrides,
} from "@/lib/roles";

type Matrix = Record<Role, Record<NavSection, boolean>>;

/** Merge stored overrides over the defaults into a full role × section grid. */
function buildMatrix(overrides: RoleAccessOverrides): Matrix {
  const m = {} as Matrix;
  for (const r of ROLES) {
    m[r] = {} as Record<NavSection, boolean>;
    for (const s of NAV_SECTIONS) {
      m[r][s.id] = overrides[r]?.[s.id] ?? DEFAULT_ROLE_ACCESS[r][s.id];
    }
  }
  return m;
}

/**
 * Super Admin grid controlling which nav sections each user type can see. Admin is
 * fixed on (it can never be locked out of its own controls). Toggles only restrict:
 * an item still needs its own role level, so this can't grant access beyond a role's
 * rank.
 */
export function RoleAccessMatrix({ initial }: { initial: RoleAccessOverrides }) {
  const [matrix, setMatrix] = useState<Matrix>(() => buildMatrix(initial));
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const toggle = (r: Role, s: NavSection) => {
    if (r === "admin") return;
    setMatrix((m) => ({ ...m, [r]: { ...m[r], [s]: !m[r][s] } }));
  };

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/role-access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ access: matrix }),
      });
      if (!res.ok) {
        toast.error("Couldn't save role access");
        return;
      }
      toast.success("Role access saved — applies on each user's next page load");
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-13">
          <thead className="border-b bg-muted/40 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5">User type</th>
              {NAV_SECTIONS.map((s) => (
                <th key={s.id} className="px-4 py-2.5 text-center font-medium" title={s.description}>
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {ROLES.map((r) => (
              <tr key={r} className="hover:bg-muted/20">
                <td className="px-4 py-3">
                  <div className="font-medium">{ROLE_META[r].label}</div>
                  <div className="mt-0.5 max-w-xs text-xs text-muted-foreground">{ROLE_META[r].description}</div>
                </td>
                {NAV_SECTIONS.map((s) => (
                  <td key={s.id} className="px-4 py-3 text-center">
                    <input
                      type="checkbox"
                      aria-label={`${ROLE_META[r].label} — ${s.label}`}
                      className="size-4 accent-primary disabled:opacity-40"
                      checked={r === "admin" ? true : matrix[r][s.id]}
                      disabled={r === "admin"}
                      onChange={() => toggle(r, s.id)}
                    />
                  </td>
                ))}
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
          A section a role can&apos;t see is hidden from its sidebar and (for Store &amp; analytics) blocked
          server-side. Toggles only restrict — items inside a section still require the role&apos;s level, so this
          never grants extra access. Super Admin always sees everything.
        </p>
      </div>

      <ConfirmDialog
        open={confirming}
        title="Save role access changes?"
        description="This changes what each user type can see across the app. It takes effect on each user's next page load."
        confirmLabel="Save"
        onConfirm={save}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}
