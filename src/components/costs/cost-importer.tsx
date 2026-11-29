"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

interface Result {
  matched: number;
  invalid: number;
  unmatched: string[];
}

export function CostImporter() {
  const router = useRouter();
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [pending, start] = useTransition();

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) f.text().then(setCsv);
  }

  function importNow() {
    if (!csv.trim()) return;
    start(async () => {
      const res = await fetch("/api/costs/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      const d = (await res.json().catch(() => ({}))) as Result & { error?: string };
      if (res.ok) {
        setResult(d);
        toast.success(`${d.matched} product cost(s) imported`);
        router.refresh();
      } else {
        toast.error(d.error ?? "Import failed");
      }
    });
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        CSV format: one row per product as <code className="font-mono text-xs">product_id,cost</code> or{" "}
        <code className="font-mono text-xs">sku,cost</code> (a header row is fine). Costs are ex-VAT.
      </p>
      <input type="file" accept=".csv,text/csv,text/plain" onChange={onFile} className="block text-sm" />
      <Textarea
        value={csv}
        onChange={(e) => setCsv(e.target.value)}
        rows={8}
        placeholder={"SKU-1001,12.50\nSKU-1002,8.00\n1042,19.99"}
        className="min-h-48 font-mono text-xs"
      />
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={importNow} disabled={pending || !csv.trim()}>
          {pending ? "Importing…" : "Import costs"}
        </Button>
        {result ? (
          <span className="text-sm text-muted-foreground">
            {result.matched} imported · {result.invalid} invalid · {result.unmatched.length} unmatched
          </span>
        ) : null}
      </div>
      {result && result.unmatched.length ? (
        <p className="text-xs text-muted-foreground">
          Unmatched (no product with that id/sku): {result.unmatched.slice(0, 20).join(", ")}
          {result.unmatched.length > 20 ? "…" : ""}
        </p>
      ) : null}
    </div>
  );
}
