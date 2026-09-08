"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiShieldCheckLine, RiClipboardLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Full-screen enrollment shown when the workspace policy REQUIRES two-factor and
 * the current user hasn't set it up. It walks setup → verify → recovery codes and
 * only reveals the app (router.refresh) once the user confirms they've saved the
 * codes — so a forced enrolment never hides the recovery codes behind the app.
 */
export function MfaRequiredGate() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);

  async function post(url: string, body?: unknown) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { ok: res.ok, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  }

  async function begin() {
    setBusy(true);
    try {
      const { ok, data } = await post("/api/account/mfa/setup");
      if (!ok) return toast.error((data.error as string) ?? "Could not start setup");
      setSetup({ secret: String(data.secret), uri: String(data.uri) });
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    try {
      const { ok, data } = await post("/api/account/mfa/enable", { code });
      if (!ok) return toast.error((data.error as string) ?? "That code didn't match");
      setRecovery(data.recoveryCodes as string[]); // stay on this screen until the user saves them
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6">
        <div className="flex items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <RiShieldCheckLine className="size-5" />
          </span>
          <h1 className="font-heading text-lg font-semibold">Set up two-factor authentication</h1>
        </div>

        {recovery ? (
          <div className="space-y-3">
            <div className="space-y-2 rounded-lg border border-amber-400/50 bg-amber-50 p-3 dark:bg-amber-500/10">
              <p className="text-sm font-medium text-amber-800 dark:text-amber-300">Save your recovery codes</p>
              <p className="text-xs text-amber-700 dark:text-amber-400/90">Each works once if you lose your authenticator. They won&apos;t be shown again.</p>
              <div className="grid grid-cols-2 gap-1.5 font-mono text-sm">
                {recovery.map((c) => (
                  <span key={c} className="rounded bg-background px-2 py-1 tabular-nums">{c}</span>
                ))}
              </div>
              <Button
                size="xs"
                variant="outline"
                onClick={() => navigator.clipboard.writeText(recovery.join("\n")).then(() => toast.success("Copied"), () => {})}
              >
                <RiClipboardLine className="size-3.5" /> Copy codes
              </Button>
            </div>
            <Button className="w-full" onClick={() => router.refresh()}>I&apos;ve saved these — continue</Button>
          </div>
        ) : setup ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Add this key to an authenticator app, then enter the 6-digit code it shows.</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 break-all rounded-md border bg-muted/40 px-2 py-1.5 font-mono text-sm tracking-wider">{setup.secret}</code>
              <Button size="xs" variant="outline" onClick={() => navigator.clipboard.writeText(setup.secret).then(() => toast.success("Copied"), () => {})}>
                <RiClipboardLine className="size-3.5" /> Copy
              </Button>
            </div>
            <a href={setup.uri} className="block text-xs text-primary hover:underline">Open in an authenticator app</a>
            <div className="flex gap-2">
              <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" inputMode="numeric" autoComplete="one-time-code" autoFocus />
              <Button disabled={busy || code.length < 6} onClick={confirm}>Verify</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Your workspace requires two-factor authentication. Set it up now to continue.</p>
            <Button className="w-full" disabled={busy} onClick={begin}>Start setup</Button>
          </div>
        )}
      </div>
    </div>
  );
}
