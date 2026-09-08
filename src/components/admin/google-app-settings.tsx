"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiLoader4Line, RiFileCopyLine, RiCheckboxCircleLine, RiErrorWarningLine, RiRefreshLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { formatRelative } from "@/lib/format";

/**
 * Platform-wide Google OAuth app credentials (one per deployment). Saved here by a
 * super-admin, then verified against Google's token endpoint — the per-user
 * "Connect Google" only appears once the app is verified *working*, not merely set.
 */
export function GoogleAppSettings({
  clientIdSet,
  clientSecretSet,
  verified,
  verifiedAt,
  redirectUris,
}: {
  clientIdSet: boolean;
  clientSecretSet: boolean;
  verified: boolean;
  verifiedAt: string | null;
  redirectUris: string[];
}) {
  const router = useRouter();
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const configured = clientIdSet && clientSecretSet;

  async function verify(): Promise<{ ok: boolean; error?: string }> {
    const res = await fetch("/api/admin/google/verify", { method: "POST" });
    return (await res.json().catch(() => ({ ok: false }))) as { ok: boolean; error?: string };
  }

  async function save() {
    const body: Record<string, string> = {};
    if (clientId.trim()) body.googleClientId = clientId.trim();
    if (clientSecret.trim()) body.googleClientSecret = clientSecret.trim();
    if (!Object.keys(body).length) return toast.error("Enter the client ID and/or secret");
    setSaving(true);
    try {
      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("Save failed");
      // Verify the freshly-saved credentials so the user Connect button unlocks
      // only when they actually work.
      const v = await verify();
      if (v.ok) toast.success("Saved & verified — users can connect");
      else toast.error(v.error ? `Saved, but ${v.error}` : "Saved, but the credentials didn't verify");
      setClientId("");
      setClientSecret("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    setTesting(true);
    try {
      const v = await verify();
      if (v.ok) toast.success("Verified — the Google app is working");
      else toast.error(v.error ?? "Verification failed");
      router.refresh();
    } catch {
      toast.error("Verification failed");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      {verified ? (
        <div className="inline-flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-sm text-emerald-700 dark:text-emerald-400">
          <RiCheckboxCircleLine className="size-4" /> Verified &amp; working — users can connect
          {verifiedAt ? <span suppressHydrationWarning className="text-emerald-700/70 dark:text-emerald-400/70">· checked {formatRelative(verifiedAt)}</span> : null}
        </div>
      ) : configured ? (
        <div className="inline-flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-sm text-amber-700 dark:text-amber-400">
          <RiErrorWarningLine className="size-4" /> Credentials saved but not verified — run “Test connection”. Users can’t connect until it passes.
        </div>
      ) : null}

      <section className="rounded-xl border bg-card p-5">
        <h2 className="mb-1 font-semibold">OAuth app credentials</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          In the Google Cloud Console, create an OAuth 2.0 Client (type &ldquo;Web application&rdquo;) with the{" "}
          <strong>Google Calendar API</strong> and <strong>Google Tasks API</strong> enabled, then paste its credentials here.
          Add these exact redirect URIs to the client (Calendar/Tasks connect, and Sign in with Google):
        </p>
        <div className="mb-4 space-y-1.5">
          {redirectUris.map((uri) => (
            <div key={uri} className="flex items-center gap-2 rounded-md border bg-muted/40 p-2">
              <code className="min-w-0 flex-1 truncate text-xs">{uri}</code>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  navigator.clipboard.writeText(uri).then(
                    () => toast.success("Copied"),
                    () => toast.error("Copy failed"),
                  );
                }}
              >
                <RiFileCopyLine className="size-4" />
              </Button>
            </div>
          ))}
        </div>
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-muted-foreground">
              Client ID {clientIdSet ? <span className="text-emerald-600 dark:text-emerald-400">· set</span> : null}
            </label>
            <input
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="…apps.googleusercontent.com"
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">
              Client secret {clientSecretSet ? <span className="text-emerald-600 dark:text-emerald-400">· set</span> : null}
            </label>
            <input
              type="password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              placeholder={clientSecretSet ? "•••••••• (leave blank to keep)" : "GOCSPX-…"}
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={save} disabled={saving || testing}>
              {saving ? <RiLoader4Line className="size-4 animate-spin" /> : null}
              Save &amp; verify
            </Button>
            {configured ? (
              <Button size="sm" variant="outline" onClick={test} disabled={saving || testing}>
                {testing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiRefreshLine className="size-4" />}
                Test connection
              </Button>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
