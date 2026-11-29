"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ActivityIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export function StripePluginForm({
  secretKeyMask,
  webhookMask,
}: {
  secretKeyMask: string | null;
  webhookMask: string | null;
}) {
  const router = useRouter();
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; mode?: string; account?: string; error?: string } | null>(null);

  async function save() {
    const body: Record<string, string> = {};
    if (secretKey.trim()) body.stripeSecretKey = secretKey.trim();
    if (webhookSecret.trim()) body.stripeWebhookSecret = webhookSecret.trim();
    if (!Object.keys(body).length) return toast.error("Enter a key to save");
    setSaving(true);
    try {
      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? "Save failed");
      }
      toast.success("Stripe keys saved");
      setSecretKey("");
      setWebhookSecret("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    setTesting(true);
    setTest(null);
    try {
      const res = await fetch("/api/admin/plugins/stripe/test", { method: "POST" });
      const d = await res.json();
      setTest(d);
      if (d.ok) toast.success(`Connected to Stripe · ${d.mode} mode`);
      else toast.error(d.error ?? "Could not verify key");
    } catch {
      toast.error("Test failed");
    } finally {
      setTesting(false);
    }
  }

  const inputCls =
    "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="space-y-4">
      <div>
        <label className="text-xs font-medium text-muted-foreground">Secret key (sk_test_… / sk_live_…)</label>
        <input
          type="password"
          autoComplete="off"
          value={secretKey}
          onChange={(e) => setSecretKey(e.target.value)}
          placeholder={secretKeyMask ? `Saved: ${secretKeyMask} — enter a new key to replace` : "sk_live_…"}
          className={inputCls + " mt-1"}
        />
      </div>
      <div>
        <label className="text-xs font-medium text-muted-foreground">Webhook signing secret (whsec_…)</label>
        <input
          type="password"
          autoComplete="off"
          value={webhookSecret}
          onChange={(e) => setWebhookSecret(e.target.value)}
          placeholder={webhookMask ? `Saved: ${webhookMask} — enter a new secret to replace` : "whsec_…"}
          className={inputCls + " mt-1"}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={save} disabled={saving}>
          {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : null}
          Save keys
        </Button>
        <Button size="sm" variant="outline" onClick={runTest} disabled={testing}>
          {testing ? <LoaderCircleIcon className="size-4 animate-spin" /> : <ActivityIcon className="size-4" />}
          Test connection
        </Button>
        {test ? (
          test.ok ? (
            <span className="text-sm text-emerald-600">
              ✓ Connected · {test.mode} mode {test.account ? `(${test.account})` : ""}
            </span>
          ) : (
            <span className="text-sm text-red-600">✗ {test.error}</span>
          )
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        Keys are stored in the database (same trust level as your other credentials) and never sent to the browser.
      </p>
    </div>
  );
}
