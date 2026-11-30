"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ClipboardListIcon, ShieldCheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Policy = "off" | "optional" | "required";

function RecoveryCodes({ codes }: { codes: string[] }) {
  function copy() {
    navigator.clipboard.writeText(codes.join("\n")).then(
      () => toast.success("Recovery codes copied"),
      () => toast.error("Could not copy"),
    );
  }
  return (
    <div className="space-y-2 rounded-xl border border-amber-400/50 bg-amber-50 p-3 dark:bg-amber-500/10">
      <p className="text-sm font-medium text-amber-800 dark:text-amber-300">Save your recovery codes</p>
      <p className="text-xs text-amber-700 dark:text-amber-400/90">
        Each works once if you lose your authenticator. They won&apos;t be shown again.
      </p>
      <div className="grid grid-cols-2 gap-1.5 font-mono text-sm">
        {codes.map((c) => (
          <span key={c} className="rounded bg-background px-2 py-1 tabular-nums">{c}</span>
        ))}
      </div>
      <Button size="xs" variant="outline" onClick={copy}>
        <ClipboardListIcon className="size-3.5" /> Copy codes
      </Button>
    </div>
  );
}

export function TwoFactor({ enabled, policy = "optional" }: { enabled: boolean; policy?: Policy }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [disableCode, setDisableCode] = useState("");
  const [regenCode, setRegenCode] = useState("");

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
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    try {
      const { ok, data } = await post("/api/account/mfa/enable", { code });
      if (!ok) return toast.error((data.error as string) ?? "That code didn't match");
      setRecovery(data.recoveryCodes as string[]);
      setSetup(null);
      toast.success("Two-factor authentication is on");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const { ok, data } = await post("/api/account/mfa/disable", { code: disableCode });
      if (!ok) return toast.error((data.error as string) ?? "Could not turn off two-factor");
      setDisableCode("");
      setRecovery(null);
      toast.success("Two-factor turned off");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function regenerate() {
    setBusy(true);
    try {
      const { ok, data } = await post("/api/account/mfa/recovery", { code: regenCode });
      if (!ok) return toast.error((data.error as string) ?? "Could not regenerate codes");
      setRegenCode("");
      setRecovery(data.recoveryCodes as string[]);
      toast.success("New recovery codes generated");
    } finally {
      setBusy(false);
    }
  }

  // Admin turned 2FA off for the whole workspace.
  if (policy === "off") {
    return <p className="text-sm text-muted-foreground">Two-factor authentication is turned off for this workspace by an admin.</p>;
  }

  // Freshly-generated recovery codes take over the card until dismissed.
  if (recovery) {
    return (
      <div className="space-y-3">
        <RecoveryCodes codes={recovery} />
        <Button variant="outline" onClick={() => setRecovery(null)}>I&apos;ve saved these</Button>
      </div>
    );
  }

  if (enabled) {
    return (
      <div className="space-y-4">
        <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
          <ShieldCheckIcon className="size-4" /> Two-factor authentication is on
          {policy === "required" ? <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">required by workspace</span> : null}.
        </p>

        <div className="grid max-w-sm gap-2">
          <Label className="text-xs text-muted-foreground">Regenerate recovery codes (enter a current code)</Label>
          <div className="flex gap-2">
            <Input value={regenCode} onChange={(e) => setRegenCode(e.target.value)} placeholder="123456" inputMode="numeric" autoComplete="one-time-code" />
            <Button variant="outline" disabled={busy || regenCode.length < 6} onClick={regenerate}>Regenerate</Button>
          </div>
        </div>

        {policy !== "required" ? (
          <div className="grid max-w-sm gap-2">
            <Label className="text-xs text-muted-foreground">Turn it off (enter a current code)</Label>
            <div className="flex gap-2">
              <Input value={disableCode} onChange={(e) => setDisableCode(e.target.value)} placeholder="123456" inputMode="numeric" autoComplete="one-time-code" />
              <Button variant="outline" disabled={busy || disableCode.length < 6} onClick={disable}>Turn off</Button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (setup) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Add this key to your authenticator app (Google Authenticator, 1Password, Authy…), then enter the 6-digit code it shows.
        </p>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Setup key</Label>
          <div className="flex items-center gap-2">
            <code className="flex-1 break-all rounded-md border bg-muted/40 px-2 py-1.5 font-mono text-sm tracking-wider">{setup.secret}</code>
            <Button
              size="xs"
              variant="outline"
              onClick={() => navigator.clipboard.writeText(setup.secret).then(() => toast.success("Key copied"), () => {})}
            >
              <ClipboardListIcon className="size-3.5" /> Copy
            </Button>
          </div>
          <a href={setup.uri} className="text-xs text-primary hover:underline">Open in an authenticator app</a>
        </div>
        <div className="flex max-w-sm gap-2">
          <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" inputMode="numeric" autoComplete="one-time-code" />
          <Button disabled={busy || code.length < 6} onClick={confirm}>Verify &amp; enable</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {policy === "required"
          ? "Two-factor is required for this workspace — set it up to keep using the app."
          : "Add a second step at sign-in with an authenticator app. Strongly recommended for admin and manager accounts."}
      </p>
      <Button disabled={busy} onClick={begin}>
        <ShieldCheckIcon className="size-4" /> Set up two-factor
      </Button>
    </div>
  );
}
