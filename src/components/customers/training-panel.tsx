"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiDeleteBinLine, RiGraduationCapLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatDate } from "@/lib/format";

export interface TrainingItem {
  id: number;
  course: string;
  completedAt: string | null;
  allowedProducts: string | null;
  note: string | null;
}

const fieldCls = "h-9 rounded-md border bg-background px-2 text-sm";

export function TrainingPanel({
  customerKey,
  training,
  canEdit,
}: {
  customerKey: string;
  training: TrainingItem[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [course, setCourse] = useState("");
  const [allowed, setAllowed] = useState("");
  const [deleting, setDeleting] = useState<number | null>(null);
  const [pending, start] = useTransition();

  function add() {
    if (!course.trim()) return;
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/training`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course, allowedProducts: allowed || null }),
      });
      if (res.ok) {
        setCourse("");
        setAllowed("");
        setOpen(false);
        toast.success("Training recorded");
        router.refresh();
      } else toast.error("Could not record training");
    });
  }

  async function del(id: number) {
    const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/training?id=${id}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("Deleted");
      router.refresh();
    } else toast.error("Delete failed");
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-base font-semibold">
          <RiGraduationCapLine className="size-4 text-sky-500" /> Training
        </h3>
        {canEdit ? (
          <Button size="sm" variant="outline" className="gap-1" onClick={() => setOpen((v) => !v)}>
            <RiAddLine className="size-4" /> Record training
          </Button>
        ) : null}
      </div>

      {open ? (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
          <input value={course} onChange={(e) => setCourse(e.target.value)} placeholder="Course / product" className={`${fieldCls} flex-1`} autoFocus />
          <input value={allowed} onChange={(e) => setAllowed(e.target.value)} placeholder="Allowed products (optional)" className={`${fieldCls} flex-1`} />
          <Button size="sm" onClick={add} disabled={pending || !course.trim()}>Save</Button>
        </div>
      ) : null}

      {training.length === 0 ? (
        <p className="text-sm text-muted-foreground">No training recorded.</p>
      ) : (
        <ul className="space-y-1.5">
          {training.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
              <div className="min-w-0">
                <span className="font-medium">{t.course}</span>
                <div className="text-xs text-muted-foreground">
                  {t.completedAt ? `Completed ${formatDate(t.completedAt)}` : "Completed —"}
                  {t.allowedProducts ? ` · cleared for ${t.allowedProducts}` : ""}
                </div>
              </div>
              {canEdit ? (
                <button onClick={() => setDeleting(t.id)} disabled={pending} className="shrink-0 text-muted-foreground hover:text-destructive">
                  <RiDeleteBinLine className="size-3.5" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this training record?"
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
