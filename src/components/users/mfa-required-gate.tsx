"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiClipboardLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import {
  AUTH_CTA,
  AuthCard,
  type BrandIdentity,
} from "@/components/auth/auth-card";
import { CodeInput } from "@/components/auth/code-input";
import { MFA_SETUP_CODE_LENGTH, mfaSetupCopy, mfaSetupStep } from "@/components/auth/mfa-setup-copy";
import { TONE_TEXT, TONE_TINT } from "@/components/briefing/tone";
import { cn } from "@/lib/utils";

/**
 * Full-screen enrollment shown when the workspace policy REQUIRES two-factor and
 * the current user hasn't set it up. It walks setup → verify → recovery codes and
 * only reveals the app (router.refresh) once the user confirms they've saved the
 * codes — so a forced enrolment never hides the recovery codes behind the app.
 *
 * Rendered from two places: /mfa-setup (a server page, which can pass the
 * white-label brand) and the app shell (which cannot). `brand` is therefore
 * optional — no branding fetched means no lockup, rather than stamping the
 * product's own name over a white-labelled workspace.
 */
export function MfaRequiredGate({ brand = null }: { brand?: BrandIdentity | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);

  const step = mfaSetupStep({ hasKey: setup !== null, hasRecoveryCodes: recovery !== null });
  const copy = mfaSetupCopy(step);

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

  async function confirm(value: string) {
    if (busy) return;
    setBusy(true);
    try {
      const { ok, data } = await post("/api/account/mfa/enable", { code: value });
      if (!ok) return toast.error((data.error as string) ?? "That code didn't match");
      setRecovery(data.recoveryCodes as string[]); // stay on this screen until the user saves them
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCard brand={brand} title={copy.title} description={copy.description}>
      {recovery ? (
        <div className="space-y-3">
          <div className={cn("space-y-2 rounded-lg border p-3", TONE_TINT.warn)}>
            <div className="grid grid-cols-2 gap-1.5 font-mono text-[13px]">
              {recovery.map((c) => (
                <span key={c} className="rounded bg-background px-2 py-1 tabular-nums">
                  {c}
                </span>
              ))}
            </div>
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                navigator.clipboard.writeText(recovery.join("\n")).then(
                  () => toast.success("Copied"),
                  () => {},
                )
              }
            >
              <RiClipboardLine className="size-3.5" /> Copy codes
            </Button>
          </div>
          <Button className={AUTH_CTA} onClick={() => router.refresh()}>
            I&apos;ve saved these — continue
          </Button>
        </div>
      ) : setup ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <code className="flex-1 break-all rounded-md border bg-muted/40 px-2 py-1.5 font-mono text-[13px] tracking-wider">
              {setup.secret}
            </code>
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                navigator.clipboard.writeText(setup.secret).then(
                  () => toast.success("Copied"),
                  () => {},
                )
              }
            >
              <RiClipboardLine className="size-3.5" /> Copy
            </Button>
          </div>
          <a href={setup.uri} className="block text-[12px] text-primary hover:underline">
            Open in an authenticator app
          </a>
          <CodeInput
            value={code}
            onChange={setCode}
            length={MFA_SETUP_CODE_LENGTH}
            onComplete={(v) => void confirm(v)}
            disabled={busy}
            autoFocus
            aria-label="Six-digit setup code"
          />
          <Button
            className={AUTH_CTA}
            disabled={busy || code.length < MFA_SETUP_CODE_LENGTH}
            onClick={() => void confirm(code)}
          >
            Verify
          </Button>
        </div>
      ) : (
        <Button className={AUTH_CTA} disabled={busy} onClick={begin}>
          {busy ? "Starting…" : "Start setup"}
        </Button>
      )}
      {/* The gate must never imply there is a way past it — the policy is
          workspace-wide, so the only exit is enrolment. Dropped once the codes
          are on screen: at that point setup has succeeded. */}
      {step === "recovery" ? null : (
        <p className={cn("mt-3 text-[11.5px]", TONE_TEXT.neutral)}>
          Ask an admin if you cannot use an authenticator app.
        </p>
      )}
    </AuthCard>
  );
}
