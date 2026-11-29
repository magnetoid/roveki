"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SignInWithGoogle } from "@/components/sign-in-with-google";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { MailboxView } from "@/lib/email/accounts";

interface FormState {
  label: string;
  imapHost: string;
  imapPort: string;
  imapUser: string;
  imapPassword: string;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: string;
  smtpUser: string;
  smtpPassword: string;
  smtpSecure: boolean;
  smtpFrom: string;
}

function emptyForm(): FormState {
  return {
    label: "",
    imapHost: "",
    imapPort: "993",
    imapUser: "",
    imapPassword: "",
    imapSecure: true,
    smtpHost: "",
    smtpPort: "465",
    smtpUser: "",
    smtpPassword: "",
    smtpSecure: true,
    smtpFrom: "",
  };
}

function fromView(m: MailboxView): FormState {
  return {
    label: m.label,
    imapHost: m.imapHost,
    imapPort: String(m.imapPort),
    imapUser: m.imapUser,
    imapPassword: "",
    imapSecure: m.imapSecure,
    smtpHost: m.smtpHost,
    smtpPort: String(m.smtpPort),
    smtpUser: m.smtpUser,
    smtpPassword: "",
    smtpSecure: m.smtpSecure,
    smtpFrom: m.smtpFrom ?? "",
  };
}

/** Known providers — picking one auto-fills the IMAP/SMTP hosts/ports so a user
 * only needs their email + app password. "custom" reveals the full manual form. */
const MAIL_PRESETS: Record<
  string,
  { imapHost: string; imapPort: string; imapSecure: boolean; smtpHost: string; smtpPort: string; smtpSecure: boolean }
> = {
  gmail: { imapHost: "imap.gmail.com", imapPort: "993", imapSecure: true, smtpHost: "smtp.gmail.com", smtpPort: "465", smtpSecure: true },
  icloud: { imapHost: "imap.mail.me.com", imapPort: "993", imapSecure: true, smtpHost: "smtp.mail.me.com", smtpPort: "587", smtpSecure: false },
  outlook: { imapHost: "outlook.office365.com", imapPort: "993", imapSecure: true, smtpHost: "smtp.office365.com", smtpPort: "587", smtpSecure: false },
};

/** Infer the provider of an existing mailbox from its IMAP host (for the edit form). */
function detectProvider(imapHost: string): string {
  const hit = Object.entries(MAIL_PRESETS).find(([, p]) => p.imapHost === imapHost);
  return hit ? hit[0] : "custom";
}

function payload(f: FormState) {
  return {
    label: f.label,
    imapHost: f.imapHost,
    imapPort: f.imapPort,
    imapUser: f.imapUser,
    imapPassword: f.imapPassword || undefined,
    imapSecure: f.imapSecure,
    smtpHost: f.smtpHost,
    smtpPort: f.smtpPort,
    smtpUser: f.smtpUser,
    smtpPassword: f.smtpPassword || undefined,
    smtpSecure: f.smtpSecure,
    smtpFrom: f.smtpFrom,
  };
}

export function MyMailboxes({ initial }: { initial: MailboxView[] }) {
  const [mailboxes, setMailboxes] = useState<MailboxView[]>(initial);
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [pending, start] = useTransition();
  const [testing, setTesting] = useState(false);
  const [provider, setProvider] = useState("gmail");
  const [removing, setRemoving] = useState<MailboxView | null>(null);

  function applyProvider(key: string) {
    setProvider(key);
    const p = MAIL_PRESETS[key];
    if (p) {
      setForm((f) => ({
        ...f,
        imapHost: p.imapHost,
        imapPort: p.imapPort,
        imapSecure: p.imapSecure,
        smtpHost: p.smtpHost,
        smtpPort: p.smtpPort,
        smtpSecure: p.smtpSecure,
      }));
    }
  }
  /** Preset flow: the single "email" field fills both IMAP + SMTP usernames. */
  function setEmail(v: string) {
    setForm((f) => ({ ...f, imapUser: v, smtpUser: v, label: f.label || v }));
  }
  /** Preset flow: one app password fills both IMAP + SMTP. */
  function setPassword(v: string) {
    setForm((f) => ({ ...f, imapPassword: v, smtpPassword: v }));
  }

  function openNew() {
    setForm({ ...emptyForm(), ...MAIL_PRESETS.gmail });
    setProvider("gmail");
    setEditingId("new");
  }
  function openEdit(m: MailboxView) {
    setForm(fromView(m));
    setProvider(detectProvider(m.imapHost));
    setEditingId(m.id);
  }
  function close() {
    setEditingId(null);
  }
  function set<K extends keyof FormState>(k: K, v: FormState[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function test() {
    setTesting(true);
    try {
      const res = await fetch("/api/email/mailboxes/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload(form)),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast.error(data.error ?? "Test failed");
      const imap = data.imap?.ok ? "IMAP ✓" : `IMAP ✗ (${data.imap?.error ?? "failed"})`;
      const smtp = data.smtp?.ok ? "SMTP ✓" : `SMTP ✗ (${data.smtp?.error ?? "failed"})`;
      if (data.ok) toast.success(`${imap} · ${smtp}`);
      else toast.error(`${imap} · ${smtp}`);
    } finally {
      setTesting(false);
    }
  }

  function save() {
    if (!form.imapHost || !form.imapUser || !form.smtpHost || !form.smtpUser) {
      return toast.error("IMAP and SMTP host + username are required.");
    }
    if (editingId === "new" && (!form.imapPassword || !form.smtpPassword)) {
      return toast.error("Enter the IMAP and SMTP passwords (app password) to connect.");
    }
    start(async () => {
      const url = editingId === "new" ? "/api/email/mailboxes" : `/api/email/mailboxes/${editingId}`;
      const method = editingId === "new" ? "POST" : "PATCH";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload(form)),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "Could not save mailbox");
        return;
      }
      const saved = data.mailbox as MailboxView;
      setMailboxes((list) => {
        const rest = list.filter((m) => m.id !== saved.id);
        return [saved, ...rest];
      });
      toast.success(editingId === "new" ? "Mailbox connected" : "Mailbox updated");
      close();
    });
  }

  async function remove(m: MailboxView) {
    const res = await fetch(`/api/email/mailboxes/${m.id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Could not remove mailbox");
      return;
    }
    setMailboxes((list) => list.filter((x) => x.id !== m.id));
    if (editingId === m.id) close();
    toast.success("Mailbox removed");
  }

  return (
    <div className="space-y-4">
      {mailboxes.length === 0 ? (
        <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
          No personal mailbox connected. Add your own Gmail / Google Workspace (or other) email to send and receive from
          it inside the CRM — in Conversations, only you see mail on your personal mailbox.
        </div>
      ) : (
        <div className="divide-y divide-border/60 rounded-xl border bg-card">
          {mailboxes.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">{m.label}</span>
                  {m.lastError ? (
                    <Badge variant="outline" className="border-rose-400 text-rose-600 dark:text-rose-400">
                      Error
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="border-emerald-400 text-emerald-600 dark:text-emerald-400">
                      Connected
                    </Badge>
                  )}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {m.provider === "google" ? `Connected with Google · ${m.smtpUser}` : `${m.smtpUser} · IMAP ${m.imapHost}:${m.imapPort}`}
                  {m.lastError ? ` · ${m.lastError}` : ""}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                {m.provider === "google" ? null : (
                  <Button variant="outline" size="sm" onClick={() => openEdit(m)}>
                    Edit
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setRemoving(m)} disabled={pending}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editingId === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <SignInWithGoogle href="/api/connectors/gmail/oauth/start" label="Sign in with Google (Gmail)" size="sm" />
          <Button variant="outline" onClick={openNew}>
            Add a mailbox manually
          </Button>
          <span className="text-xs text-muted-foreground">
            One‑click uses your Google sign‑in (no app password). Manual works for any provider.
          </span>
        </div>
      ) : (
        <div className="rounded-xl border bg-card p-4">
          <div className="mb-3 text-sm font-medium">{editingId === "new" ? "Connect a mailbox" : "Edit mailbox"}</div>
          <div className="grid gap-3">
            <div className="grid gap-2">
              <Label htmlFor="mb-provider">Provider</Label>
              <NativeSelect
                id="mb-provider"
                value={provider}
                onChange={(e) => applyProvider(e.target.value)}
                className="w-full"
              >
                <NativeSelectOption value="gmail">Gmail / Google Workspace</NativeSelectOption>
                <NativeSelectOption value="icloud">iCloud Mail</NativeSelectOption>
                <NativeSelectOption value="outlook">Outlook / Microsoft 365</NativeSelectOption>
                <NativeSelectOption value="custom">Other (manual IMAP/SMTP)</NativeSelectOption>
              </NativeSelect>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="mb-label">Label</Label>
              <Input id="mb-label" value={form.label} placeholder="My work email" onChange={(e) => set("label", e.target.value)} />
            </div>

            {provider !== "custom" ? (
              <>
                <div className="grid gap-2">
                  <Label>Email address</Label>
                  <Input value={form.imapUser} placeholder="you@company.com" onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="grid gap-2">
                  <Label>App password</Label>
                  <Input
                    type="password"
                    value={form.imapPassword}
                    placeholder={editingId === "new" ? "16‑character app password" : "•••• (unchanged)"}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                {provider === "gmail" ? (
                  <p className="text-xs text-muted-foreground">
                    Google needs a 16‑character{" "}
                    <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer" className="underline">
                      App Password
                    </a>{" "}
                    (2‑Step Verification must be on) — not your normal password. Works for both Gmail and Google Workspace. Or
                    skip the app password entirely and use <strong>“Connect Gmail (one‑click)”</strong> above.
                  </p>
                ) : provider === "icloud" ? (
                  <p className="text-xs text-muted-foreground">
                    iCloud needs an app‑specific password from{" "}
                    <a href="https://appleid.apple.com" target="_blank" rel="noreferrer" className="underline">
                      appleid.apple.com
                    </a>
                    .
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Microsoft 365 / Outlook may need an app password, and your admin may need to enable SMTP AUTH.
                  </p>
                )}
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">Server settings (auto‑configured)</summary>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <div className="grid gap-1">
                      <Label>IMAP host</Label>
                      <Input value={form.imapHost} onChange={(e) => set("imapHost", e.target.value)} />
                    </div>
                    <div className="grid gap-1">
                      <Label>IMAP port</Label>
                      <Input value={form.imapPort} onChange={(e) => set("imapPort", e.target.value)} />
                    </div>
                    <div className="grid gap-1">
                      <Label>SMTP host</Label>
                      <Input value={form.smtpHost} onChange={(e) => set("smtpHost", e.target.value)} />
                    </div>
                    <div className="grid gap-1">
                      <Label>SMTP port</Label>
                      <Input value={form.smtpPort} onChange={(e) => set("smtpPort", e.target.value)} />
                    </div>
                  </div>
                </details>
              </>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>IMAP host (receive)</Label>
                    <Input value={form.imapHost} placeholder="imap.gmail.com" onChange={(e) => set("imapHost", e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label>IMAP port</Label>
                    <Input value={form.imapPort} placeholder="993" onChange={(e) => set("imapPort", e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label>IMAP username</Label>
                    <Input value={form.imapUser} placeholder="you@company.com" onChange={(e) => set("imapUser", e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label>IMAP password / app password</Label>
                    <Input
                      type="password"
                      value={form.imapPassword}
                      placeholder={editingId === "new" ? "" : "•••• (unchanged)"}
                      onChange={(e) => set("imapPassword", e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>SMTP host (send)</Label>
                    <Input value={form.smtpHost} placeholder="smtp.gmail.com" onChange={(e) => set("smtpHost", e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label>SMTP port</Label>
                    <Input value={form.smtpPort} placeholder="465" onChange={(e) => set("smtpPort", e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label>SMTP username</Label>
                    <Input value={form.smtpUser} placeholder="you@company.com" onChange={(e) => set("smtpUser", e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label>SMTP password / app password</Label>
                    <Input
                      type="password"
                      value={form.smtpPassword}
                      placeholder={editingId === "new" ? "" : "•••• (unchanged)"}
                      onChange={(e) => set("smtpPassword", e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-sm">
                  <Label>
                    <Checkbox checked={form.imapSecure} onCheckedChange={(c) => set("imapSecure", c)} />
                    IMAP SSL
                  </Label>
                  <Label>
                    <Checkbox checked={form.smtpSecure} onCheckedChange={(c) => set("smtpSecure", c)} />
                    SMTP SSL (port 465)
                  </Label>
                </div>
              </>
            )}

            <div className="grid gap-2">
              <Label htmlFor="mb-from">From header (optional)</Label>
              <Input id="mb-from" value={form.smtpFrom} placeholder="You <you@company.com>" onChange={(e) => set("smtpFrom", e.target.value)} />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={save} disabled={pending}>
                {editingId === "new" ? "Connect" : "Save"}
              </Button>
              <Button variant="outline" onClick={test} disabled={testing}>
                {testing ? "Testing…" : "Test connection"}
              </Button>
              <Button variant="ghost" onClick={close} disabled={pending}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.label ?? "mailbox"}?`}
        description="Its received mail stays, but it stops syncing."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (removing) await remove(removing);
        }}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}
