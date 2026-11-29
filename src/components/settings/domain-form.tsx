"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiGlobalLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export function DomainForm({
  initialDomain,
  fallback,
  initialEffective,
}: {
  initialDomain: string;
  fallback: string;
  initialEffective: string;
}) {
  const router = useRouter();
  const [domain, setDomain] = useState(initialDomain);
  const [saved, setSaved] = useState(initialDomain);
  const [effective, setEffective] = useState(initialEffective);
  const [busy, setBusy] = useState<"save" | "clear" | null>(null);
  const [confirm, setConfirm] = useState<null | { value: string; which: "save" | "clear" }>(null);

  const fallbackHost = (() => {
    try {
      return new URL(fallback).host;
    } catch {
      return fallback || "your app domain";
    }
  })();

  async function submit(value: string, which: "save" | "clear") {
    setBusy(which);
    try {
      const res = await fetch("/api/settings/domain", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ domain: value }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string; effective?: string };
      if (!res.ok) throw new Error(d.error ?? "Save failed");
      setDomain(value);
      setSaved(value);
      if (typeof d.effective === "string") setEffective(d.effective);
      toast.success(which === "clear" ? "Custom domain cleared." : "Custom domain saved.");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="max-w-2xl space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Custom domain</CardTitle>
          <CardDescription>
            Currently serving from <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{effective}</code>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <label className="block text-xs font-medium text-muted-foreground">Your domain</label>
          <div className="flex flex-wrap gap-2">
            <input
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="https://crm.yourdomain.com"
              className="min-w-0 flex-1 rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button onClick={() => setConfirm({ value: domain.trim(), which: "save" })} disabled={busy !== null || domain.trim() === saved}>
              {busy === "save" ? <RiLoader4Line className="size-4 animate-spin" /> : <RiGlobalLine className="size-4" />} Save
            </Button>
            {saved ? (
              <Button
                variant="ghost"
                onClick={() => setConfirm({ value: "", which: "clear" })}
                disabled={busy !== null}
                className="text-destructive hover:bg-destructive/10"
              >
                {busy === "clear" ? <RiLoader4Line className="size-4 animate-spin" /> : null} Clear
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">How to set it up</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>
              Pick a subdomain, e.g. <code className="rounded bg-muted px-1 text-xs">crm.yourdomain.com</code>.
            </li>
            <li>
              Add a <strong>CNAME</strong> record pointing it at{" "}
              <code className="rounded bg-muted px-1 text-xs">{fallbackHost}</code>.
            </li>
            <li>Add that subdomain to this app in your hosting (the proxy in front of the app) and wait for it to verify.</li>
            <li>
              Enter <code className="rounded bg-muted px-1 text-xs">https://crm.yourdomain.com</code> above and Save.
            </li>
          </ol>
          <p>
            From then on the WordPress plugin, its embed scripts, all tracking and the plugin download use your domain —
            the default one never shows on your storefront. Re-download the plugin after changing this so it points at
            the new domain.
          </p>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.which === "clear" ? "Clear your custom domain?" : "Change your storefront domain?"}
        description="This changes the domain your embed scripts, tracking and plugin download serve from. Re-download the WordPress plugin afterwards so it points at the new domain."
        confirmLabel={confirm?.which === "clear" ? "Clear" : "Save"}
        onConfirm={async () => {
          if (confirm) await submit(confirm.value, confirm.which);
        }}
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}
