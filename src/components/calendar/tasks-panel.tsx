"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleCheckIcon, ClockIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format";
import type { DashTask } from "@/lib/crm/dashboard";

const BUCKETS: { key: DashTask["timing"]; label: string; labelCls: string }[] = [
  { key: "overdue", label: "Overdue", labelCls: "text-rose-600 dark:text-rose-400" },
  { key: "today", label: "Due today", labelCls: "text-amber-600 dark:text-amber-400" },
  { key: "upcoming", label: "Upcoming", labelCls: "text-muted-foreground" },
];

/** The viewer's open tasks beside the calendar — tick to complete, click
 * through to the contact. Due dates also appear as dots on the grid; this
 * panel is the actionable list. */
export function TasksPanel({ tasks: initial }: { tasks: DashTask[] }) {
  const router = useRouter();
  const [tasks, setTasks] = useState(initial);
  const [busy, setBusy] = useState<number | null>(null);

  async function complete(t: DashTask) {
    setBusy(t.id);
    setTasks((prev) => prev.filter((x) => x.id !== t.id)); // optimistic
    try {
      const res = await fetch(`/api/tasks/${t.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "completed" }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Update failed");
      toast.success("Task completed", { description: t.title });
      router.refresh();
    } catch (e) {
      setTasks((prev) => [...prev, t].sort((a, b) => (a.dueAt ?? "9999") < (b.dueAt ?? "9999") ? -1 : 1));
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(null);
    }
  }

  if (tasks.length === 0) {
    return (
      <div className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
        <CircleCheckIcon className="mx-auto mb-2 size-6 text-emerald-500" />
        No open tasks — anything assigned to you lands here, and its due date on the calendar.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {BUCKETS.map(({ key, label, labelCls }) => {
        const group = tasks.filter((t) => t.timing === key);
        if (!group.length) return null;
        return (
          <section key={key} className="rounded-xl border bg-card">
            <h3 className={cn("flex items-center gap-2 border-b px-3 py-2 text-xs font-semibold", labelCls)}>
              {label}
              <span className="font-normal normal-case text-muted-foreground">{group.length}</span>
            </h3>
            <ul className="divide-y divide-border/60">
              {group.map((t) => (
                <li key={t.id} className="flex items-start gap-2.5 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => complete(t)}
                    disabled={busy === t.id}
                    title="Mark completed"
                    aria-label={`Complete “${t.title}”`}
                    className="mt-0.5 size-4 shrink-0 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 border-2 border-muted-foreground/40 transition-colors hover:border-emerald-500 hover:bg-emerald-500/20 disabled:opacity-40"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{t.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      {t.dueAt ? (
                        <span className="inline-flex items-center gap-1">
                          <ClockIcon className="size-3" /> {formatDate(t.dueAt)}
                        </span>
                      ) : null}
                      {t.customerKey ? (
                        <Link
                          href={`/contacts/${encodeURIComponent(t.customerKey)}`}
                          className="truncate hover:text-foreground hover:underline"
                        >
                          {t.customerName ?? t.customerKey}
                        </Link>
                      ) : null}
                      {t.priority === "high" ? (
                        <Badge variant="outline" className="border-rose-300 px-1 py-0 text-2xs text-rose-600 dark:border-rose-700 dark:text-rose-400">
                          high
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <p className="px-1 text-xs text-muted-foreground">
        Tasks are created on a contact&rsquo;s page (or by automations); due dates show on the calendar automatically.
      </p>
    </div>
  );
}
