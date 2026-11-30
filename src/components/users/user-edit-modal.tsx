"use client";

import { useId, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { KeyRoundIcon, LoaderCircleIcon, SendIcon, ShieldCheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/modal";
import { ConfirmDialog, InputDialog } from "@/components/ui/confirm-dialog";
import { formatRelative } from "@/lib/format";
import { ROLES, ROLE_META } from "@/lib/roles";
import type { ManagedUser } from "./users-manager";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

/** One labelled row in the Security section: title + hint on the left, action on the right. */
function SecurityRow({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <div className="text-sm font-medium">{title}</div>
        <div className="text-xs text-muted-foreground">{hint}</div>
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/**
 * Full per-user editor for Super Admin → Users. Profile (name/email), access
 * (role/active) and account security (password set/reset-link, two-factor
 * reset, sign-out-everywhere, MCP key revoke) in one place. Self-targeting
 * safety rails mirror the server guards — the API is the source of truth.
 */
export function UserEditModal({
  user,
  isSelf,
  emailConfigured,
  onClose,
}: {
  user: ManagedUser;
  isSelf: boolean;
  emailConfigured: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(user.name ?? "");
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState(user.role);
  const [pending, start] = useTransition();
  const [acting, setActing] = useState(false);
  const [settingPassword, setSettingPassword] = useState(false);
  const [confirming, setConfirming] = useState<"mfa" | "sessions" | "mcp" | "deactivate" | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const uid = useId();

  const profileDirty =
    name.trim() !== (user.name ?? "") || email.trim() !== user.email || role !== user.role;

  function patch(body: Record<string, unknown>, ok: string) {
    start(async () => {
      const res = await fetch(`/api/users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(ok);
        router.refresh();
      } else {
        toast.error(data.error ?? "Update failed");
      }
    });
  }

  // Serialized guard so a double-click can't fire an action (e.g. a second reset
  // email / token) before the first resolves.
  async function action(kind: string, ok: string) {
    if (acting) return;
    setActing(true);
    try {
      const res = await fetch(`/api/users/${user.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: kind }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(ok);
        router.refresh();
      } else {
        toast.error(data.error ?? "Action failed");
      }
    } finally {
      setActing(false);
    }
  }

  function saveProfile() {
    if (!email.trim().includes("@")) {
      toast.error("Enter a valid email address.");
      return;
    }
    // Send only what changed — echoing an unchanged role would bump the target's
    // sessionVersion server-side and sign them out on every trivial save.
    const body: Record<string, unknown> = {};
    if (name.trim() !== (user.name ?? "")) body.name = name.trim();
    if (email.trim() !== user.email) body.email = email.trim();
    if (!isSelf && role !== user.role) body.role = role;
    if (Object.keys(body).length === 0) return;
    patch(body, "User updated");
  }

  // Don't silently drop unsaved profile edits on a stray backdrop click / Escape;
  // require a confirm when the form is dirty.
  const guardedClose = () => {
    if (profileDirty) {
      setDiscarding(true);
      return;
    }
    onClose();
  };

  return (
    <Modal open onClose={guardedClose} size="lg">
      <ModalHeader title={user.name ? `Edit ${user.name}` : `Edit ${user.email}`} onClose={guardedClose} />
      <ModalBody className="space-y-5">
        {/* ------------------------------ Profile ------------------------------ */}
        <section className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid gap-1">
              <Label htmlFor={`${uid}-name`} className="text-xs text-muted-foreground">Name</Label>
              <Input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`${uid}-email`} className="text-xs text-muted-foreground">Email (used to sign in)</Label>
              <Input id={`${uid}-email`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
          <div className="grid gap-1">
            <Label htmlFor={`${uid}-role`} className="text-xs text-muted-foreground">Role</Label>
            <NativeSelect id={`${uid}-role`} className="w-full" value={role} disabled={isSelf} onChange={(e) => setRole(e.target.value)}>
              {ROLES.map((r) => (
                <NativeSelectOption key={r} value={r}>{ROLE_META[r].label}</NativeSelectOption>
              ))}
            </NativeSelect>
            <span className="block text-xs text-muted-foreground">
              {isSelf ? "You can't change your own role." : ROLE_META[role as (typeof ROLES)[number]]?.description}
            </span>
          </div>
          <div className="flex justify-end">
            <Button size="sm" onClick={saveProfile} disabled={pending || !profileDirty}>
              {pending ? <LoaderCircleIcon className="size-4 animate-spin" /> : null} Save changes
            </Button>
          </div>
        </section>

        {/* ------------------------------ Security ----------------------------- */}
        <section className="rounded-lg border px-3 py-1 [&>div+div]:border-t">
          {isSelf ? (
            <SecurityRow title="Your own security" hint="Change your password and two-factor from Account settings.">
              <Button variant="outline" size="sm" render={<Link href="/settings/account" />}>
                Account settings
              </Button>
            </SecurityRow>
          ) : (
            <SecurityRow title="Password" hint={emailConfigured ? "Set one directly, or email a self-service reset link." : "Set a new password directly."}>
              {emailConfigured ? (
                <Button variant="outline" size="sm" className="gap-1" disabled={!user.active || acting}
                  onClick={() => void action("sendResetLink", `Reset link emailed to ${user.email}`)}>
                  <SendIcon className="size-3.5" /> Email reset link
                </Button>
              ) : null}
              <Button variant="outline" size="sm" className="gap-1" onClick={() => setSettingPassword(true)}>
                <KeyRoundIcon className="size-3.5" /> Set password
              </Button>
            </SecurityRow>
          )}

          {!isSelf ? (
            <SecurityRow
              title="Two-factor authentication"
              hint={user.mfaEnabled ? "Enrolled. Reset if they lost their device and recovery codes." : "Not enrolled."}
            >
              <Badge variant={user.mfaEnabled ? "default" : "outline"}>{user.mfaEnabled ? "On" : "Off"}</Badge>
              {user.mfaEnabled ? (
                <Button variant="outline" size="sm" className="gap-1" disabled={acting} onClick={() => setConfirming("mfa")}>
                  <ShieldCheckIcon className="size-3.5" /> Reset
                </Button>
              ) : null}
            </SecurityRow>
          ) : null}

          {!isSelf ? (
            <SecurityRow title="Sessions" hint="Sign this user out of every device immediately.">
              <Button variant="outline" size="sm" disabled={acting} onClick={() => setConfirming("sessions")}>
                Sign out everywhere
              </Button>
            </SecurityRow>
          ) : null}

          {user.hasMcpKey ? (
            <SecurityRow title="MCP access key" hint="Personal API key for AI/MCP access. Revoke if compromised.">
              <Button variant="outline" size="sm" disabled={acting} onClick={() => setConfirming("mcp")}>
                Revoke key
              </Button>
            </SecurityRow>
          ) : null}

          {!isSelf ? (
            <SecurityRow
              title={user.active ? "Deactivate account" : "Account disabled"}
              hint={user.active ? "Blocks sign-in and ends all sessions. Their data stays." : "Sign-in is blocked."}
            >
              {user.active ? (
                <Button variant="destructive" size="sm" onClick={() => setConfirming("deactivate")}>
                  Deactivate
                </Button>
              ) : (
                <Button variant="outline" size="sm" disabled={pending} onClick={() => patch({ active: true }, "Account reactivated")}>
                  Reactivate
                </Button>
              )}
            </SecurityRow>
          ) : null}
        </section>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" suppressHydrationWarning>
          <span>Last sign-in: {user.lastLoginAt ? formatRelative(user.lastLoginAt) : "never"}</span>
          {user.createdAt ? <span>Created: {formatRelative(user.createdAt)}</span> : null}
        </div>
      </ModalBody>

      <InputDialog
        open={settingPassword}
        title="Set password"
        description={`New password for ${user.email} (min 8 chars). They'll be signed out everywhere.`}
        label="New password"
        placeholder="Min 8 characters"
        submitLabel="Set password"
        onSubmit={(pw) => {
          if (pw.length < 8) {
            toast.error("Password must be at least 8 characters.");
            return;
          }
          patch({ newPassword: pw }, "Password set");
        }}
        onClose={() => setSettingPassword(false)}
      />

      <ConfirmDialog
        open={discarding}
        title="Discard unsaved changes?"
        confirmLabel="Discard"
        destructive
        onConfirm={() => onClose()}
        onClose={() => setDiscarding(false)}
      />
      <ConfirmDialog
        open={confirming === "mfa"}
        title="Reset two-factor?"
        description={`${user.email} will be able to sign in with just their password and will be prompted to re-enrol. All their sessions end now. They'll be notified by email when possible.`}
        confirmLabel="Reset two-factor"
        destructive
        onConfirm={() => action("resetMfa", "Two-factor reset")}
        onClose={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === "sessions"}
        title="Sign out everywhere?"
        description={`${user.email} will be signed out of every device and will need to sign in again.`}
        confirmLabel="Sign out everywhere"
        onConfirm={() => action("revokeSessions", "Signed out everywhere")}
        onClose={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === "mcp"}
        title="Revoke MCP key?"
        description="Any AI/MCP client using this key loses access immediately. They can generate a new key from their account settings."
        confirmLabel="Revoke key"
        destructive
        onConfirm={() => action("revokeMcpKey", "MCP key revoked")}
        onClose={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === "deactivate"}
        title="Deactivate account?"
        description={`${user.email} won't be able to sign in and all their sessions end now. Nothing they own is deleted — you can reactivate at any time.`}
        confirmLabel="Deactivate"
        destructive
        onConfirm={async () => {
          const res = await fetch(`/api/users/${user.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ active: false }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            toast.success("Account deactivated");
            router.refresh();
          } else {
            toast.error(data.error ?? "Update failed");
          }
        }}
        onClose={() => setConfirming(null)}
      />
    </Modal>
  );
}
