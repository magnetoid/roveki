"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Building2Icon, HandshakeIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { formatCurrency, formatNumber } from "@/lib/format";
import type { CompanyDupGroup } from "@/lib/crm/dedup";

/** One duplicate-company cluster: pick the canonical spelling, merge the rest. */
function GroupCard({ group, currency }: { group: CompanyDupGroup; currency: string }) {
  const router = useRouter();
  const [canonical, setCanonical] = useState(group.suggested);
  const [merging, setMerging] = useState(false);

  async function merge() {
    setMerging(true);
    try {
      let moved = 0;
      for (const v of group.variants) {
        if (v.name === canonical) continue;
        const res = await fetch("/api/companies/rename", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ from: v.name, to: canonical }),
        });
        const d = (await res.json().catch(() => ({}))) as { updated?: number; error?: string };
        if (!res.ok) throw new Error(d.error ?? "Rename failed");
        moved += d.updated ?? 0;
      }
      toast.success(`Merged — ${moved} contact${moved === 1 ? "" : "s"} now under "${canonical}".`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Merge failed");
    } finally {
      setMerging(false);
    }
  }

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-medium">
        <Building2Icon className="size-4 text-muted-foreground" />
        {group.variants.length} spellings of the same company
      </div>
      <RadioGroup
        name={`canon-${group.key}`}
        value={canonical}
        onValueChange={(v) => setCanonical(v as string)}
        className="gap-1.5"
      >
        {group.variants.map((v) => (
          <Label key={v.name} className="cursor-pointer rounded-md border px-3 py-2 font-normal has-data-checked:border-primary has-data-checked:bg-primary/5">
            <RadioGroupItem value={v.name} />
            <span className="min-w-0 flex-1 truncate font-medium">{v.name}</span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {formatNumber(v.contacts)} contact{v.contacts === 1 ? "" : "s"} · {formatCurrency(v.totalSpent, currency, 0)}
            </span>
          </Label>
        ))}
      </RadioGroup>
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Every other spelling&apos;s contacts move to the selected name.</span>
        <Button size="sm" onClick={merge} disabled={merging}>
          {merging ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <HandshakeIcon className="size-3.5" />}
          Merge into selected
        </Button>
      </div>
    </div>
  );
}

export function CompanyDedupPanel({ groups, currency }: { groups: CompanyDupGroup[]; currency: string }) {
  if (groups.length === 0) {
    return (
      <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        No duplicate company spellings found — names are compared ignoring case, punctuation and legal suffixes (Ltd/Limited/PLC…).
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {groups.map((g) => (
        <GroupCard key={g.key} group={g} currency={currency} />
      ))}
    </div>
  );
}
