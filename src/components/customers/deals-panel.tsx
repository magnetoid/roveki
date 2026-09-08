"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiDeleteBinLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog, InputDialog } from "@/components/ui/confirm-dialog";
import { DEAL_STAGES, dealStageLabel } from "@/lib/crm/constants";
import { formatCurrency, formatDate } from "@/lib/format";
import type { DealView } from "@/lib/crm/deals";

const fieldCls = "h-9 rounded-md border bg-background px-2 text-sm";

export function dealStageClass(stage: string): string {
  if (stage === "converted")
    return "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400";
  if (stage === "lost") return "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400";
  return "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400";
}

export function DealsPanel({
  customerKey,
  deals,
  currency,
}: {
  customerKey: string;
  deals: DealView[];
  currency: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");
  const [productsInterest, setProductsInterest] = useState("");
  const [stage, setStage] = useState("lead");
  const [expectedCloseAt, setExpectedCloseAt] = useState("");
  const [markingLost, setMarkingLost] = useState<DealView | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [pending, start] = useTransition();

  function add() {
    if (!title.trim()) return;
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/deals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          value: value || null,
          productsInterest,
          stage,
          expectedCloseAt: expectedCloseAt || null,
        }),
      });
      if (res.ok) {
        setTitle("");
        setValue("");
        setProductsInterest("");
        setStage("lead");
        setExpectedCloseAt("");
        setOpen(false);
        toast.success("Deal created");
        router.refresh();
      } else {
        toast.error("Could not create deal");
      }
    });
  }

  function patch(id: number, body: Record<string, unknown>) {
    start(async () => {
      const res = await fetch(`/api/deals/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) router.refresh();
      else toast.error("Update failed");
    });
  }

  function changeStage(d: DealView, next: string) {
    if (next === "lost") {
      setMarkingLost(d);
    } else {
      patch(d.id, { stage: next });
    }
  }

  async function del(id: number) {
    const res = await fetch(`/api/deals/${id}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("Deal deleted");
      router.refresh();
    } else toast.error("Could not delete");
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold">Opportunities</h3>
        <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)} className="gap-1">
          <RiAddLine className="size-4" /> Add deal
        </Button>
      </div>

      {open ? (
        <div className="space-y-2 rounded-lg border p-3">
          <input
            className="w-full rounded-md border bg-background px-2 py-2 text-sm"
            placeholder="Deal title (e.g. Prodermis trial order)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
          <input
            className="w-full rounded-md border bg-background px-2 py-2 text-sm"
            placeholder="Products of interest (e.g. Prodermis, Pro Eye)"
            value={productsInterest}
            onChange={(e) => setProductsInterest(e.target.value)}
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="number"
              className={fieldCls}
              placeholder="Value"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <select value={stage} onChange={(e) => setStage(e.target.value)} className={fieldCls}>
              {DEAL_STAGES.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
            <input
              type="date"
              className={fieldCls}
              value={expectedCloseAt}
              onChange={(e) => setExpectedCloseAt(e.target.value)}
            />
          </div>
          <div className="flex justify-end">
            <Button size="sm" onClick={add} disabled={pending || !title.trim()}>
              Create deal
            </Button>
          </div>
        </div>
      ) : null}

      {deals.length === 0 ? (
        <p className="text-sm text-muted-foreground">No opportunities yet.</p>
      ) : (
        <ul className="space-y-2">
          {deals.map((d) => (
            <li key={d.id} className="rounded-lg border p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link href={`/deals/${d.id}`} className="text-sm font-medium hover:underline">
                    {d.title}
                  </Link>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {d.value ? <span className="tabular-nums">{formatCurrency(d.value, currency)}</span> : null}
                    {d.productsInterest ? <span>· {d.productsInterest}</span> : null}
                    {d.expectedCloseAt ? <span>· close {formatDate(d.expectedCloseAt)}</span> : null}
                    {d.ownerName ? <span>· {d.ownerName}</span> : null}
                  </div>
                  {d.reasonLost ? (
                    <div className="mt-0.5 text-xs text-rose-600">Lost: {d.reasonLost}</div>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge className={dealStageClass(d.stage)}>{dealStageLabel(d.stage)}</Badge>
                  <button onClick={() => setDeleting(d.id)} disabled={pending} className="text-muted-foreground hover:text-destructive">
                    <RiDeleteBinLine className="size-3.5" />
                  </button>
                </div>
              </div>
              <select
                value={d.stage}
                disabled={pending}
                onChange={(e) => changeStage(d, e.target.value)}
                className="mt-2 h-8 rounded-md border bg-background px-2 text-xs"
              >
                {DEAL_STAGES.map((s) => (
                  <option key={s.value} value={s.value}>Move to: {s.label}</option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}

      <InputDialog
        open={markingLost !== null}
        title="Mark deal as lost"
        label="Reason lost (optional)"
        allowEmpty
        submitLabel="Mark as lost"
        onSubmit={(value) => {
          if (markingLost) patch(markingLost.id, { stage: "lost", reasonLost: value });
        }}
        onClose={() => setMarkingLost(null)}
      />

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this deal?"
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (deleting !== null) await del(deleting);
        }}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
