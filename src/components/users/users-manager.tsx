"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PencilLineIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatRelative } from "@/lib/format";
import { ROLES, ROLE_META, roleLabel } from "@/lib/roles";
import { UserEditModal } from "./user-edit-modal";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";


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
          <PlusIcon className="size-4" /> Add user
        </Button>
      </div>

      {open ? (
        <div className="grid gap-2 rounded-xl border p-3 sm:grid-cols-2">
          <Input placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <NativeSelect className="w-full" value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLES.map((r) => (
              <NativeSelectOption key={r} value={r}>{ROLE_META[r].label}</NativeSelectOption>
            ))}
          </NativeSelect>
          {invite ? null : (
            <Input
              type="password"
              placeholder="Password (min 8)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
          <div className="sm:col-span-2 flex items-center justify-between gap-3">
            {emailConfigured ? (
              <Label className="font-normal text-muted-foreground">
                <Checkbox checked={invite} onCheckedChange={(c) => setInvite(c)} />
                Email an invite link — they set their own password
              </Label>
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

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>2FA</TableHead>
              <TableHead>Last login</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((u) => (
              <TableRow key={u.id}>
                <TableCell>
                  <div className="font-medium">
                    {u.name || "—"}
                    {u.id === currentUserId ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span> : null}
                  </div>
                  <div className="text-xs text-muted-foreground">{u.email}</div>
                </TableCell>
                <TableCell>
                  <Badge variant="outline">{roleLabel(u.role)}</Badge>
                </TableCell>
                <TableCell>
                  {u.active ? (
                    <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                      Active
                    </Badge>
                  ) : (
                    <Badge variant="outline">Disabled</Badge>
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground">{u.mfaEnabled ? "On" : "—"}</TableCell>
                <TableCell suppressHydrationWarning className="text-muted-foreground">
                  {u.lastLoginAt ? formatRelative(u.lastLoginAt) : "never"}
                </TableCell>
                <TableCell>
                  <div className="flex justify-end">
                    <Button variant="outline" size="sm" className="gap-1" onClick={() => setEditingId(u.id)}>
                      <PencilLineIcon className="size-3.5" /> Edit
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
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
