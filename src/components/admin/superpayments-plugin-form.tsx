"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiLoader4Line, RiPulseLine, RiFileCopyLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/** Small copy-to-clipboard affordance for the webhook URL. */
export function CopyWebhookUrl({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Webhook URL copied");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy");
    }
  }
  return (
    <div className="mt-2 flex items-center gap-2">
      <code className="block flex-1 break-all rounded bg-muted px-2 py-1.5 text-xs">{url}</code>
      <Button size="sm" variant="outline" onClick={copy}>
        <RiFileCopyLine className="size-4" />
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

export function SuperPaymentsPluginForm({
  secretKeyMask,
  brandId,
  webhookMask,
}: {
  secretKeyMask: string | null;
  brandId: string | null;
  webhookMask: string | null;
}) {
  const router = useRouter();
  const [secretKey, setSecretKey] = useState("");
  const [brand, setBrand] = useState(brandId ?? "");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; mode?: string; error?: string } | null>(null);

  async function save() {
    const body: Record<string, string> = {};
    if (secretKey.trim()) body.superSecretKey = secretKey.trim();
    // Brand ID is not secret — always send it (may be cleared).
    body.superBrandId = brand.trim();
    if (webhookSecret.trim()) body.superWebhookSecret = webhookSecret.trim();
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
      toast.success("Super Payments settings saved");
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
      const res = await fetch("/api/admin/plugins/superpayments/test", { method: "POST" });
      const d = await res.json();
      setTest(d);
      if (d.ok) toast.success(`Connected to Super Payments · ${d.mode ?? "unknown"} mode`);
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
        <label className="text-xs font-medium text-muted-foreground">Secret key (sk_test_… / sk_prod_…)</label>
        <input
          type="password"
          autoComplete="off"
          value={secretKey}
          onChange={(e) => setSecretKey(e.target.value)}
          placeholder={secretKeyMask ? `Saved: ${secretKeyMask} — enter a new key to replace` : "sk_prod_…"}
          className={inputCls + " mt-1"}
        />
      </div>
      <div>
        <label className="text-xs font-medium text-muted-foreground">Brand ID (UUID)</label>
        <input
          type="text"
          autoComplete="off"
          value={brand}
          onChange={(e) => setBrand(e.target.value)}
          placeholder="00000000-0000-0000-0000-000000000000"
          className={inputCls + " mt-1"}
        />
      </div>
      <div>
        <label className="text-xs font-medium text-muted-foreground">Webhook Confirmation ID (PWH_…)</label>
        <input
          type="password"
          autoComplete="off"
          value={webhookSecret}
          onChange={(e) => setWebhookSecret(e.target.value)}
          placeholder={webhookMask ? `Saved: ${webhookMask} — enter a new secret to replace` : "PWH_…"}
          className={inputCls + " mt-1"}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={save} disabled={saving}>
          {saving ? <RiLoader4Line className="size-4 animate-spin" /> : null}
          Save settings
        </Button>
        <Button size="sm" variant="outline" onClick={runTest} disabled={testing}>
          {testing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiPulseLine className="size-4" />}
          Test connection
        </Button>
        {test ? (
          test.ok ? (
            <span className="text-sm text-emerald-600">✓ Connected · {test.mode ?? "unknown"} mode</span>
          ) : (
            <span className="text-sm text-red-600">✗ {test.error}</span>
          )
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        Keys come from your Super Payments portal. The key prefix selects the environment automatically —{" "}
        <code>sk_prod_…</code> uses live, <code>sk_test_…</code> uses test. Secrets are stored in the database (same
        trust level as your other credentials) and never sent to the browser.
      </p>
    </div>
  );
}
