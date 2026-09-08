"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { RiLoader4Line, RiSaveLine, RiShieldCheckLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { CredentialsStatus } from "@/lib/settings";

function Field({
  id,
  label,
  type = "text",
  placeholder,
  current,
  value,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  type?: string;
  placeholder?: string;
  current?: string | null;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        value={value}
        placeholder={current ? "••••••••••••" : placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="font-mono text-sm"
        autoComplete="off"
      />
      <p className="text-xs text-muted-foreground">
        {current !== undefined
          ? current
            ? `Current: ${current}${hint ? ` · ${hint}` : ""}`
            : `Not set${hint ? ` · ${hint}` : ""}`
          : hint}
      </p>
    </div>
  );
}

export function CredentialsForm({ initial }: { initial: CredentialsStatus }) {
  const router = useRouter();
  const [wooStoreUrl, setWooStoreUrl] = useState(initial.wooStoreUrl ?? "");
  const [wooConsumerKey, setWooConsumerKey] = useState("");
  const [wooConsumerSecret, setWooConsumerSecret] = useState("");
  const [omnisendApiKey, setOmnisendApiKey] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      // Send the URL always; send secrets only when typed (empty = keep existing).
      const body: Record<string, string> = { wooStoreUrl };
      if (wooConsumerKey) body.wooConsumerKey = wooConsumerKey;
      if (wooConsumerSecret) body.wooConsumerSecret = wooConsumerSecret;
      if (omnisendApiKey) body.omnisendApiKey = omnisendApiKey;

      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("Save failed");
      toast.success("Credentials saved", { description: "Validate them on Connections." });
      setWooConsumerKey("");
      setWooConsumerSecret("");
      setOmnisendApiKey("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Credentials</CardTitle>
        <CardDescription>
          Stored in your local database (env vars are used as a fallback). Secrets are never shown back —
          leave a field blank to keep the current value.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-3">
          <div className="text-sm font-medium">WooCommerce</div>
          <Field
            id="woo-url"
            label="Store URL"
            type="url"
            placeholder="https://your-store.com"
            value={wooStoreUrl}
            onChange={setWooStoreUrl}
            hint="Settings → Advanced → REST API"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              id="woo-key"
              label="Consumer Key"
              type="password"
              placeholder="ck_…"
              current={initial.wooConsumerKey}
              value={wooConsumerKey}
              onChange={setWooConsumerKey}
            />
            <Field
              id="woo-secret"
              label="Consumer Secret"
              type="password"
              placeholder="cs_…"
              current={initial.wooConsumerSecret}
              value={wooConsumerSecret}
              onChange={setWooConsumerSecret}
            />
          </div>
        </div>

        <div className="space-y-3">
          <div className="text-sm font-medium">Omnisend</div>
          <Field
            id="om-key"
            label="API key"
            type="password"
            placeholder="omnisend api key"
            current={initial.omnisendApiKey}
            value={omnisendApiKey}
            onChange={setOmnisendApiKey}
            hint="Read-only by default — enable writing in Settings → Connectors"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={save} disabled={saving}>
            {saving ? <RiLoader4Line className="animate-spin" /> : <RiSaveLine />} Save credentials
          </Button>
          <Button variant="outline" render={<Link href="/settings/connectors" />}>
            <RiShieldCheckLine /> Validate on Connections
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
