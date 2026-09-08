"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiCheckboxCircleFill, RiCheckboxBlankCircleLine, RiDeleteBinLine, RiGiftLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatDate } from "@/lib/format";

export interface SampleItem {
  id: number;
  product: string;
  sentAt: string | null;
  converted: boolean;
  note: string | null;
}

const fieldCls = "h-9 rounded-md border bg-background px-2 text-sm";

export function SamplesPanel({
  customerKey,
  samples,
  canEdit,
}: {
  customerKey: string;
  samples: SampleItem[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [product, setProduct] = useState("");
  const [note, setNote] = useState("");
  const [deleting, setDeleting] = useState<number | null>(null);
  const [pending, start] = useTransition();

  function add() {
    if (!product.trim()) return;
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/samples`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product, note: note || null }),
      });
      if (res.ok) {
        setProduct("");
        setNote("");
        setOpen(false);
        toast.success("Sample logged");
        router.refresh();
      } else toast.error("Could not log sample");
    });
  }

  function toggle(s: SampleItem) {
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/samples?id=${s.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ converted: !s.converted }),
      });
      if (res.ok) router.refresh();
      else toast.error("Update failed");
    });
  }

  async function del(id: number) {
    const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/samples?id=${id}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("Deleted");
      router.refresh();
    } else toast.error("Delete failed");
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-base font-semibold">
          <RiGiftLine className="size-4 text-pink-500" /> Samples
        </h3>
        {canEdit ? (
          <Button size="sm" variant="outline" className="gap-1" onClick={() => setOpen((v) => !v)}>
            <RiAddLine className="size-4" /> Log sample
          </Button>
        ) : null}
      </div>

      {open ? (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
          <input value={product} onChange={(e) => setProduct(e.target.value)} placeholder="Product sampled" className={`${fieldCls} flex-1`} autoFocus />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className={`${fieldCls} flex-1`} />
          <Button size="sm" onClick={add} disabled={pending || !product.trim()}>Save</Button>
        </div>
      ) : null}

      {samples.length === 0 ? (
        <p className="text-sm text-muted-foreground">No samples logged.</p>
      ) : (
        <ul className="space-y-1.5">
          {samples.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
              <div className="min-w-0">
                <span className="font-medium">{s.product}</span>
                {s.note ? <span className="text-muted-foreground"> · {s.note}</span> : null}
                <div className="text-xs text-muted-foreground">{s.sentAt ? `Sent ${formatDate(s.sentAt)}` : "Sent —"}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  onClick={() => canEdit && toggle(s)}
                  disabled={!canEdit || pending}
                  title={s.converted ? "Converted to an order" : "Mark as converted"}
                  className={`inline-flex items-center gap-1 text-xs font-medium ${s.converted ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {s.converted ? <RiCheckboxCircleFill className="size-4" /> : <RiCheckboxBlankCircleLine className="size-4" />}
                  {s.converted ? "Converted" : "Not yet"}
                </button>
                {canEdit ? (
                  <button onClick={() => setDeleting(s.id)} disabled={pending} className="text-muted-foreground hover:text-destructive">
                    <RiDeleteBinLine className="size-3.5" />
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this sample record?"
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
