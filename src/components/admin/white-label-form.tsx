"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiLoader4Line, RiUploadLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Branding } from "@/lib/settings";
import { downscaleImage, type ResizeOpts } from "@/lib/image/downscale";

/** Super Admin → White-label: name, logo, favicon and accent colour. Images are
 * read to capped data-URLs client-side and stored in the settings blob. */
export function WhiteLabelForm({ initial }: { initial: Branding }) {
  const router = useRouter();
  const [name, setName] = useState(initial.brandName ?? "");
  const [tagline, setTagline] = useState(initial.brandTagline ?? "");
  const [aiName, setAiName] = useState(initial.aiName ?? "");
  const [logo, setLogo] = useState<string | null>(initial.brandLogo);
  const [logoDark, setLogoDark] = useState<string | null>(initial.brandLogoDark);
  const [favicon, setFavicon] = useState<string | null>(initial.brandFavicon);
  const [kaisha, setKaisha] = useState<string | null>(initial.kaishaAvatar);
  const [useColor, setUseColor] = useState(Boolean(initial.brandColor));
  const [color, setColor] = useState(initial.brandColor ?? "#2563eb");
  const [saving, setSaving] = useState(false);

  async function pickImage(file: File | undefined, opts: ResizeOpts, set: (v: string) => void) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast.error("Choose an image file.");
    try {
      // Big images are welcome — they're resized down here before saving.
      set(await downscaleImage(file, opts));
    } catch {
      toast.error("Could not process that image.");
    }
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/whitelabel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          brandName: name.trim(),
          brandTagline: tagline.trim(),
          aiName: aiName.trim(),
          brandLogo: logo ?? "",
          brandLogoDark: logoDark ?? "",
          brandFavicon: favicon ?? "",
          brandColor: useColor ? color : "",
          kaishaAvatar: kaisha ?? "",
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) {
        toast.error(d.error ?? "Save failed");
        return;
      }
      toast.success("Branding saved");
      router.refresh();
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  const label = "text-sm font-medium";
  const hint = "mt-0.5 text-xs text-muted-foreground";

  return (
    <div className="max-w-2xl space-y-5">
      <section className="rounded-xl border bg-card p-5">
        <label className={label}>Brand name</label>
        <p className={hint}>Shown in the sidebar, on the login screen and in the browser tab. Leave blank to keep the default.</p>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Prodermis CRM" className="mt-2" maxLength={80} />
      </section>

      <section className="rounded-xl border bg-card p-5">
        <label className={label}>Tagline</label>
        <p className={hint}>A short line shown under the logo in the sidebar (in place of &ldquo;Customer 360 CRM&rdquo;). Leave blank to hide it.</p>
        <Input value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="e.g. Aesthetics CRM" className="mt-2" maxLength={60} />
      </section>

      <section className="rounded-xl border bg-card p-5">
        <label className={label}>AI copilot name</label>
        <p className={hint}>The name for the AI assistant across the chat and sidebar. Leave blank for &ldquo;Kaisha&rdquo;.</p>
        <Input value={aiName} onChange={(e) => setAiName(e.target.value)} placeholder="Kaisha" className="mt-2" maxLength={40} />
      </section>

      <section className="rounded-xl border bg-card p-5">
        <label className={label}>Logo (light mode)</label>
        <p className={hint}>Shown in the sidebar header and on the login screen (in place of the letter tile). Used in both themes unless you add a dark-mode logo below. Any size — it&apos;s resized to fit automatically.</p>
        <div className="mt-3 flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted/40">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- data-URL preview
              <img src={logo} alt="Logo preview" className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="text-xs text-muted-foreground">None</span>
            )}
          </span>
          <label className="cursor-pointer">
            <span className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2.5 text-[0.8rem] font-medium hover:bg-muted">
              <RiUploadLine className="size-3.5" /> Upload
            </span>
            <input type="file" accept="image/*" className="hidden" onChange={(e) => pickImage(e.target.files?.[0], { maxDim: 512, mime: "image/png" }, setLogo)} />
          </label>
          {logo ? (
            <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10" onClick={() => setLogo(null)}>
              Remove
            </Button>
          ) : null}
        </div>
      </section>

      <section className="rounded-xl border bg-card p-5">
        <label className={label}>Logo (dark mode)</label>
        <p className={hint}>Optional. Shown when the app is in dark theme — upload a light-coloured logo here so it stays legible. Falls back to the light-mode logo when empty.</p>
        <div className="mt-3 flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg border bg-slate-900">
            {logoDark ? (
              // eslint-disable-next-line @next/next/no-img-element -- data-URL preview
              <img src={logoDark} alt="Dark logo preview" className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="text-xs text-slate-400">None</span>
            )}
          </span>
          <label className="cursor-pointer">
            <span className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2.5 text-[0.8rem] font-medium hover:bg-muted">
              <RiUploadLine className="size-3.5" /> Upload
            </span>
            <input type="file" accept="image/*" className="hidden" onChange={(e) => pickImage(e.target.files?.[0], { maxDim: 512, mime: "image/png" }, setLogoDark)} />
          </label>
          {logoDark ? (
            <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10" onClick={() => setLogoDark(null)}>
              Remove
            </Button>
          ) : null}
        </div>
      </section>

      <section className="rounded-xl border bg-card p-5">
        <label className={label}>Favicon</label>
        <p className={hint}>The browser-tab icon. Any square image — it&apos;s resized to a small icon automatically.</p>
        <div className="mt-3 flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-md border bg-muted/40">
            {favicon ? (
              // eslint-disable-next-line @next/next/no-img-element -- data-URL preview
              <img src={favicon} alt="Favicon preview" className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="text-[10px] text-muted-foreground">None</span>
            )}
          </span>
          <label className="cursor-pointer">
            <span className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2.5 text-[0.8rem] font-medium hover:bg-muted">
              <RiUploadLine className="size-3.5" /> Upload
            </span>
            <input type="file" accept="image/*" className="hidden" onChange={(e) => pickImage(e.target.files?.[0], { maxDim: 128, square: true, mime: "image/png" }, setFavicon)} />
          </label>
          {favicon ? (
            <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10" onClick={() => setFavicon(null)}>
              Remove
            </Button>
          ) : null}
        </div>
      </section>

      <section className="rounded-xl border bg-card p-5">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={useColor} onChange={(e) => setUseColor(e.target.checked)} className="size-4 accent-primary" />
          Override the accent colour
        </label>
        <p className={hint}>Used across buttons, links and highlights, in both light and dark themes.</p>
        {useColor ? (
          <div className="mt-3 flex items-center gap-2">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="size-9 cursor-pointer rounded border bg-transparent" aria-label="Accent colour" />
            <Input value={color} onChange={(e) => setColor(e.target.value)} className="w-32 font-mono" maxLength={7} />
          </div>
        ) : null}
      </section>

      <section className="rounded-xl border bg-card p-5">
        <label className={label}>Kaisha avatar</label>
        <p className={hint}>The photo for the Kaisha copilot — shown in the chat and the sidebar. Drop in any photo; it&apos;s cropped square and resized automatically.</p>
        <div className="mt-3 flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl border bg-muted/40">
            {kaisha ? (
              // eslint-disable-next-line @next/next/no-img-element -- data-URL preview
              <img src={kaisha} alt="Kaisha avatar preview" className="size-full object-cover" />
            ) : (
              <span className="text-xs text-muted-foreground">None</span>
            )}
          </span>
          <label className="cursor-pointer">
            <span className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2.5 text-[0.8rem] font-medium hover:bg-muted">
              <RiUploadLine className="size-3.5" /> Upload
            </span>
            <input type="file" accept="image/*" className="hidden" onChange={(e) => pickImage(e.target.files?.[0], { maxDim: 256, square: true, mime: "image/jpeg" }, setKaisha)} />
          </label>
          {kaisha ? (
            <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10" onClick={() => setKaisha(null)}>
              Remove
            </Button>
          ) : null}
        </div>
      </section>

      <Button onClick={save} disabled={saving}>
        {saving ? <RiLoader4Line className="size-4 animate-spin" /> : null} Save branding
      </Button>
    </div>
  );
}
