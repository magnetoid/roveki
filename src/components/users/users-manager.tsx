"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiPencilLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatRelative } from "@/lib/format";
import { ROLES, ROLE_META, roleLabel } from "@/lib/roles";
import { UserEditModal } from "./user-edit-modal";

const fieldCls = "h-9 rounded-md border bg-background px-2 text-sm";

export interface ManagedUser {
  id: number;
  name: string | null;
  email: string;
  role: string;
  active: boolean;
  mfaEnabled: boolean;
  hasMcpKey: boolean;
  lastLoginAt: string | null;
  createdAt: string | null;
}

export function UsersManager({
  users,
  currentUserId,
  emailConfigured,
}: {
  users: ManagedUser[];
  currentUserId: number;
  emailConfigured: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("sales");
  // Invite = create with a random password and email a set-your-password link,
  // so the admin never knows (or has to share) the person's credentials.
  const [invite, setInvite] = useState(emailConfigured);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [pending, start] = useTransition();

  // Derive from props so the open modal always shows post-refresh data
  // (e.g. the 2FA badge flips right after a reset).
  const editing = editingId !== null ? (users.find((u) => u.id === editingId) ?? null) : null;

  function create() {
    start(async () => {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(invite ? { email, name, role, invite: true } : { email, name, password, role }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setEmail("");
        setName("");
        setPassword("");
        setRole("sales");
        setOpen(false);
        if (data.warning) toast.warning(data.warning);
        else toast.success(invite ? `Invite sent to ${email.trim()}` : "User created");
        router.refresh();
      } else {
        toast.error(data.error ?? "Could not create user");
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setOpen((v) => !v)} className="gap-1">
          <RiAddLine className="size-4" /> Add user
        </Button>
      </div>

      {open ? (
        <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
          <input className={fieldCls} placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className={fieldCls} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <select className={fieldCls} value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>{ROLE_META[r].label}</option>
            ))}
          </select>
          {invite ? null : (
            <input
              className={fieldCls}
              type="password"
              placeholder="Password (min 8)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
          <div className="sm:col-span-2 flex items-center justify-between gap-3">
            {emailConfigured ? (
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} />
                Email an invite link — they set their own password
              </label>
            ) : (
              <span />
            )}
            <Button
              size="sm"
              onClick={create}
              disabled={pending || !email.includes("@") || (!invite && password.length < 8)}
            >
              {invite ? "Send invite" : "Create user"}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">User</th>
              <th className="px-3 py-2 font-medium">Role</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">2FA</th>
              <th className="px-3 py-2 font-medium">Last login</th>
              <th className="px-3 py-2 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b last:border-0">
                <td className="px-3 py-2">
                  <div className="font-medium">
                    {u.name || "—"}
                    {u.id === currentUserId ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span> : null}
                  </div>
                  <div className="text-xs text-muted-foreground">{u.email}</div>
                </td>
                <td className="px-3 py-2">
                  <Badge variant="outline">{roleLabel(u.role)}</Badge>
                </td>
                <td className="px-3 py-2">
                  {u.active ? (
                    <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                      Active
                    </Badge>
                  ) : (
                    <Badge variant="outline">Disabled</Badge>
                  )}
                </td>
                <td className="px-3 py-2 text-muted-foreground">{u.mfaEnabled ? "On" : "—"}</td>
                <td suppressHydrationWarning className="px-3 py-2 text-muted-foreground">
                  {u.lastLoginAt ? formatRelative(u.lastLoginAt) : "never"}
                </td>
                <td className="px-3 py-2">
                  <div className="flex justify-end">
                    <Button variant="outline" size="sm" className="gap-1" onClick={() => setEditingId(u.id)}>
                      <RiPencilLine className="size-3.5" /> Edit
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing ? (
        <UserEditModal
          user={editing}
          isSelf={editing.id === currentUserId}
          emailConfigured={emailConfigured}
          onClose={() => setEditingId(null)}
        />
      ) : null}
    </div>
  );
}
