"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { validateShopLinkPattern } from "@/lib/dynamic-newsletters/links";

export function DynamicNewslettersPluginForm({
  shopLinkPattern,
  fillCategoryIds,
  categories,
}: {
  shopLinkPattern: string;
  fillCategoryIds: number[];
  categories: { id: number; name: string }[];
}) {
  const router = useRouter();
  const uid = useId();
  const [pattern, setPattern] = useState(shopLinkPattern);
  const [fill, setFill] = useState<number[]>(fillCategoryIds);
  const [saving, setSaving] = useState(false);
  const patternError = validateShopLinkPattern(pattern);

  function toggle(id: number, on: boolean) {
    setFill((cur) => (on ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((x) => x !== id)));
  }

  async function save() {
    if (patternError) {
      toast.error(patternError);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/plugins/dynamic-newsletters", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shopLinkPattern: pattern.trim(), fillCategoryIds: fill }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) {
        toast.error(d.error ?? "Couldn't save the settings");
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

  return (
    <div className="space-y-5">
      <div>
        <Label htmlFor={`${uid}-pattern`} className="text-xs text-muted-foreground">
          Shop link pattern
        </Label>
        <Input
          id={`${uid}-pattern`}
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          placeholder="https://shop.example.com/products/{handle}"
          className="mt-1"
          aria-invalid={patternError ? true : undefined}
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Used for Medusa products, which have no page address of their own. Example:
          https://shop.example.com/products/{"{handle}"}
        </p>
        {patternError ? <p className="mt-1 text-xs text-destructive">{patternError}</p> : null}
      </div>

      <div>
        <p className="text-xs font-medium text-muted-foreground">Fill gaps from these categories</p>
        <p className="mt-1 text-xs text-muted-foreground">
          When set, only these categories fill the slots your picks leave. Leave all unticked to allow every
          published product.
        </p>
        {categories.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No categories synced from the store yet.</p>
        ) : (
          <div className="mt-2 grid max-h-64 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
            {categories.map((c) => (
              <Label key={c.id} htmlFor={`${uid}-cat-${c.id}`} className="flex items-center gap-2 text-sm font-normal">
                <Checkbox
                  id={`${uid}-cat-${c.id}`}
                  checked={fill.includes(c.id)}
                  onCheckedChange={(on) => toggle(c.id, on)}
                />
                {c.name}
              </Label>
            ))}
          </div>
        )}
      </div>

      <Button size="sm" onClick={save} disabled={saving || Boolean(patternError)}>
        {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : null}
        Save settings
      </Button>
    </div>
  );
}
