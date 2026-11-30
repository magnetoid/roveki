"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_FORM_CONFIG, type LandingSeo, type LandingFormConfig } from "@/lib/landing/types";

export function LandingSettings({
  id,
  publicBase,
  initial,
}: {
  id: number;
  publicBase: string;
  initial: { name: string; slug: string; seo: LandingSeo | null; form: LandingFormConfig | null };
}) {
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [slug, setSlug] = useState(initial.slug);
  const [seo, setSeo] = useState<LandingSeo>(initial.seo ?? {});
  const [form, setForm] = useState<LandingFormConfig>(initial.form ?? DEFAULT_FORM_CONFIG);
  const [saving, setSaving] = useState(false);

  const setF = <K extends keyof LandingFormConfig>(k: K, v: LandingFormConfig[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(`/api/landing-pages/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, slug, seo, form }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(d.error ?? "Save failed");
        return;
      }
      toast.success("Settings saved");
      router.refresh();
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  const hint = "text-xs text-muted-foreground";
  const field = "mt-1.5";

  return (
    <div className="space-y-5">
      <section className="rounded-xl border bg-card p-5">
        <h3 className="font-medium">Page</h3>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div>
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} className={field} maxLength={120} />
          </div>
          <div>
            <Label>URL slug</Label>
            <div className={`${field} flex items-center gap-1 text-sm`}>
              <span className="whitespace-nowrap text-muted-foreground">{publicBase}/p/</span>
              <Input value={slug} onChange={(e) => setSlug(e.target.value)} className="font-mono" maxLength={64} />
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-xl border bg-card p-5">
        <h3 className="font-medium">SEO</h3>
        <p className={hint}>How the page appears in search results and when shared.</p>
        <div className="mt-3 space-y-3">
          <div>
            <Label>Title</Label>
            <Input value={seo.title ?? ""} onChange={(e) => setSeo((s) => ({ ...s, title: e.target.value }))} className={field} placeholder={name} maxLength={120} />
          </div>
          <div>
            <Label>Description</Label>
            <Textarea
              value={seo.description ?? ""}
              onChange={(e) => setSeo((s) => ({ ...s, description: e.target.value }))}
              rows={2}
              maxLength={300}
              className={field}
            />
          </div>
          <div>
            <Label>Social image URL</Label>
            <Input value={seo.ogImage ?? ""} onChange={(e) => setSeo((s) => ({ ...s, ogImage: e.target.value }))} className={field} placeholder="https://…" />
          </div>
        </div>
      </section>

      <section className="rounded-xl border bg-card p-5">
        <div className="flex items-center justify-between">
          <h3 className="font-medium">Lead form</h3>
          <Label className="cursor-pointer font-normal">
            <Checkbox checked={form.enabled} onCheckedChange={(c) => setF("enabled", c)} />
            {form.enabled ? "On" : "Off"}
          </Label>
        </div>
        {form.enabled ? (
          <div className="mt-3 space-y-3">
            <div>
              <Label>Tag applied to new leads</Label>
              <Input value={form.tag} onChange={(e) => setF("tag", e.target.value)} className={field} placeholder={`Landing: ${name}`} maxLength={80} />
              <p className={`${hint} mt-1`}>Leave blank to use &ldquo;Landing: {name}&rdquo;. An automation with a matching &ldquo;tag added&rdquo; trigger picks these leads up.</p>
            </div>
            <div>
              <Label>Consent checkbox text</Label>
              <Input value={form.consentText} onChange={(e) => setF("consentText", e.target.value)} className={field} maxLength={300} />
            </div>
            <Label className="font-normal">
              <Checkbox checked={form.consentRequired} onCheckedChange={(c) => setF("consentRequired", c)} />
              Require the consent box to be ticked
            </Label>
            <div>
              <Label>Success message</Label>
              <Input value={form.successMessage} onChange={(e) => setF("successMessage", e.target.value)} className={field} maxLength={300} />
            </div>
            <div>
              <Label>Redirect after submit (optional)</Label>
              <Input value={form.redirectUrl ?? ""} onChange={(e) => setF("redirectUrl", e.target.value)} className={field} placeholder="https://… (leave blank to show the message)" />
            </div>
            <Label className="font-normal">
              <Checkbox checked={form.notify === "staff"} onCheckedChange={(c) => setF("notify", c ? "staff" : "none")} />
              Notify the team when a lead comes in
            </Label>
          </div>
        ) : (
          <p className={`${hint} mt-2`}>The form is hidden — this page won&apos;t capture leads.</p>
        )}
      </section>

      <Button onClick={save} disabled={saving}>
        {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : null} Save settings
      </Button>
    </div>
  );
}
