"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCurrency, formatDate } from "@/lib/format";
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_SEVERITIES,
  complaintCategoryLabel,
  complaintSeverityLabel,
} from "@/lib/crm/constants";
import type { ProfileOrder } from "@/lib/crm/customer-profile";
import type { ComplaintView } from "@/lib/crm/complaints";

const SEVERITY_TONE: Record<string, string> = {
  high: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400",
  medium: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400",
  low: "bg-muted text-muted-foreground",
};

export function ComplaintsPanel({
  customerKey,
  complaints,
  issues,
  currency,
}: {
  customerKey: string;
  complaints: ComplaintView[];
  issues: ProfileOrder[];
  currency: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [category, setCategory] = useState("other");
  const [severity, setSeverity] = useState("medium");
  const [orderId, setOrderId] = useState("");
  const [pending, start] = useTransition();

  function add() {
    if (!body.trim()) return;
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/complaints`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, category, severity, orderId: orderId || null }),
      });
      if (res.ok) {
        setBody("");
        setCategory("other");
        setSeverity("medium");
        setOrderId("");
        setOpen(false);
        toast.success("Complaint logged");
        router.refresh();
      } else {
        toast.error("Could not log complaint");
      }
    });
  }

  return (
    <div className="space-y-4">
      {/* Logged complaints (typed table) — manual create + list */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">
            Logged complaints{complaints.length ? ` (${complaints.length})` : ""}
          </span>
          <Button size="sm" variant="outline" onClick={() => setOpen((o) => !o)}>
            <PlusIcon className="size-4" /> Log complaint
          </Button>
        </div>

        {open ? (
          <div className="space-y-2 rounded-xl border bg-card/60 p-3">
            <textarea
              className="min-h-[64px] w-full rounded-lg border bg-background p-2 text-sm"
              placeholder="What happened?"
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <select
                className="rounded-lg border bg-background px-2 py-1.5 text-sm"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {COMPLAINT_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                className="rounded-lg border bg-background px-2 py-1.5 text-sm"
                value={severity}
                onChange={(e) => setSeverity(e.target.value)}
              >
                {COMPLAINT_SEVERITIES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
              <Input
                className="w-32"
                placeholder="Order # (optional)"
                inputMode="numeric"
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
              />
              <Button size="sm" onClick={add} disabled={pending || !body.trim()}>
                {pending ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        ) : null}

        {complaints.length ? (
          <ul className="space-y-2">
            {complaints.map((c) => (
              <li key={c.id} className="rounded-xl border bg-card/60 p-2.5 text-sm">
                <div className="flex items-center gap-2">
                  <TriangleAlertIcon className="size-4 shrink-0 text-rose-500" />
                  <span className="font-medium">{complaintCategoryLabel(c.category)}</span>
                  <Badge className={SEVERITY_TONE[c.severity] ?? SEVERITY_TONE.low}>
                    {complaintSeverityLabel(c.severity)}
                  </Badge>
                  {c.orderId ? <span className="text-xs text-muted-foreground">#{c.orderId}</span> : null}
                  <span className="ml-auto text-xs text-muted-foreground">{formatDate(c.createdAt)}</span>
                </div>
                <p className="mt-1 text-sm">{c.body}</p>
                {c.createdByName ? (
                  <span className="text-xs text-muted-foreground">— {c.createdByName}</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No complaints logged yet.</p>
        )}
      </div>

      {/* Order-derived issues (refunded / cancelled / failed) */}
      {issues.length ? (
        <div className="space-y-2">
          <span className="text-xs font-medium text-muted-foreground">Order issues ({issues.length})</span>
          <ul className="space-y-2">
            {issues.map((o) => {
              const refunded = Number(o.refundedTotal) > 0;
              return (
                <li key={o.id} className="flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2">
                    <TriangleAlertIcon className="size-4 shrink-0 text-rose-500" />
                    <span>#{o.number ?? o.id}</span>
                    <span className="text-xs text-muted-foreground">{formatDate(o.dateCreated)}</span>
                    <Badge className="bg-rose-100 capitalize text-rose-700 dark:bg-rose-500/15 dark:text-rose-400">
                      {o.status}
                    </Badge>
                  </div>
                  {refunded ? (
                    <span className="shrink-0 text-sm tabular-nums text-rose-600">
                      −{formatCurrency(o.refundedTotal, currency)}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
