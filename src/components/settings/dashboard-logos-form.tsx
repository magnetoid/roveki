"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, UploadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { downscaleImage } from "@/lib/image/downscale";
import { Label } from "@/components/ui/label";

/**
 * The dashboard logo (light + dark) on the project Brand page. A focused twin of
 * the Super Admin → White-label logo controls, writing the SAME branding via
 * /api/settings/whitelabel — so a project admin can set the logo without opening
 * Super Admin. Only the two logo keys are sent, so name/colour/favicon are left
 * untouched.
 */
export function DashboardLogosForm({
  initialLogo,
  initialLogoDark,
}: {
  initialLogo: string | null;
  initialLogoDark: string | null;
}) {
  const router = useRouter();
  const [logo, setLogo] = useState<string | null>(initialLogo);
  const [logoDark, setLogoDark] = useState<string | null>(initialLogoDark);
  const [saving, setSaving] = useState(false);

  async function pick(file: File | undefined, set: (v: string) => void) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast.error("Choose an image file.");
    try {
      set(await downscaleImage(file, { maxDim: 512, mime: "image/png" }));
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
        body: JSON.stringify({ brandLogo: logo ?? "", brandLogoDark: logoDark ?? "" }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) {
        toast.error(d.error ?? "Save failed");
        return;
      }
      toast.success("Dashboard logo saved");
      router.refresh();
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  const slot = (
    value: string | null,
    set: (v: string | null) => void,
    label: string,
    hint: string,
    dark: boolean,
  ) => (
    <div>
      <div className="text-sm font-medium">{label}</div>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      <div className="mt-2 flex items-center gap-3">
        <span
          className={`grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg border ${dark ? "bg-sidebar" : "bg-muted/40"}`}
        >
          {value ? (
            // eslint-disable-next-line @next/next/no-img-element -- data-URL preview
            <img src={value} alt={`${label} preview`} className="max-h-full max-w-full object-contain" />
          ) : (
            <span className={`text-xs ${dark ? "text-sidebar-foreground/70" : "text-muted-foreground"}`}>None</span>
          )}
        </span>
        <Label className="cursor-pointer">
          <span className="inline-flex h-7 items-center gap-1.5 rounded-lg border bg-background px-2.5 text-[0.8rem] font-medium hover:bg-muted">
            <UploadIcon className="size-3.5" /> Upload
          </span>
          <input type="file" accept="image/*" className="hidden" onChange={(e) => pick(e.target.files?.[0], set)} />
        </Label>
        {value ? (
          <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10" onClick={() => set(null)}>
            Remove
          </Button>
        ) : null}
      </div>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Dashboard logo</CardTitle>
        <CardDescription>
          Shown in the sidebar and on the login screen. The sidebar is dark in both themes, so add a light-coloured dark-mode logo for it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {slot(logo, setLogo, "Light mode", "Used on the login screen, and in the sidebar on a white tile when no dark-mode logo is set.", false)}
        {slot(logoDark, setLogoDark, "Dark mode", "Recommended — a light-coloured logo for the dark sidebar and for dark theme. Falls back to the light logo.", true)}
        <div>
          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : null}
            Save logo
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
