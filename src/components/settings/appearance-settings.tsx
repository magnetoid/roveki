"use client";

import { useState, useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FONT_OPTIONS, type UserPreferences } from "@/lib/crm/preferences-constants";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";


/** Personal appearance controls (theme, font, text size, table density). Each
 * applies live to <html> and autosaves — no Save button — matching how these
 * were applied from the old Quick-settings popup. */
export function AppearanceSettings({ initial }: { initial: UserPreferences }) {
  const { theme, setTheme } = useTheme();
  const [density, setDensity] = useState(initial.density ?? "comfortable");
  const [fontChoice, setFontChoice] = useState(initial.fontChoice ?? "figtree");
  const [textSize, setTextSize] = useState(initial.textSize ?? "md");

  // next-themes only resolves the theme after mount — avoid a hydration mismatch
  // on the Theme select (false on server, true on client).
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  async function patch(body: Partial<UserPreferences>) {
    try {
      const res = await fetch("/api/settings/preferences", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error();
    } catch {
      toast.error("Couldn't save that — try again.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Appearance</CardTitle>
        <CardDescription>How the CRM looks for you. Changes apply instantly.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-1.5">
          <Label htmlFor="appr-theme">Theme</Label>
          <NativeSelect
            id="appr-theme"
            value={mounted ? (theme ?? "system") : "system"}
            onChange={(e) => setTheme(e.target.value)}
            className="w-52"
          >
            <NativeSelectOption value="system">System</NativeSelectOption>
            <NativeSelectOption value="light">Light</NativeSelectOption>
            <NativeSelectOption value="dark">Dark</NativeSelectOption>
          </NativeSelect>
          <p className="text-xs text-muted-foreground">Saved on this device.</p>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="appr-font">Font</Label>
          <NativeSelect
            id="appr-font"
            value={fontChoice}
            onChange={(e) => {
              const v = e.target.value;
              setFontChoice(v);
              document.documentElement.dataset.font = v;
              void patch({ fontChoice: v });
            }}
            className="w-52"
            // Preview each option in its own typeface where the browser allows it.
            style={{ fontFamily: `var(--font-${fontChoice === "system" || fontChoice === "figtree" ? "sans" : fontChoice})` }}
          >
            {FONT_OPTIONS.map((f) => (
              <NativeSelectOption key={f.value} value={f.value}>
                {f.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <p className="text-xs text-muted-foreground">The typeface used across the app.</p>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="appr-textsize">Text size</Label>
          <NativeSelect
            id="appr-textsize"
            value={textSize}
            onChange={(e) => {
              const v = e.target.value;
              setTextSize(v);
              document.documentElement.dataset.textSize = v;
              void patch({ textSize: v });
            }}
            className="w-52"
          >
            <NativeSelectOption value="sm">Small</NativeSelectOption>
            <NativeSelectOption value="md">Default</NativeSelectOption>
            <NativeSelectOption value="lg">Large</NativeSelectOption>
          </NativeSelect>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="appr-density">Table density</Label>
          <NativeSelect
            id="appr-density"
            value={density}
            onChange={(e) => {
              const v = e.target.value;
              setDensity(v);
              document.documentElement.dataset.density = v;
              void patch({ density: v });
            }}
            className="w-52"
          >
            <NativeSelectOption value="comfortable">Comfortable</NativeSelectOption>
            <NativeSelectOption value="compact">Compact</NativeSelectOption>
          </NativeSelect>
          <p className="text-xs text-muted-foreground">Compact fits more rows on data-heavy pages.</p>
        </div>
      </CardContent>
    </Card>
  );
}
