"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiCalendarScheduleLine, RiCheckLine, RiCloseLine, RiEyeLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { TASK_TYPES, TASK_PRIORITIES, taskTypeLabel } from "@/lib/crm/constants";
import { formatRelative } from "@/lib/format";
import type { TaskView } from "@/lib/crm/activity";

const fieldCls = "h-9 rounded-md border bg-background px-2 text-sm";

const PRIORITY_DOT: Record<string, string> = {
  high: "bg-rose-500",
  normal: "bg-blue-500",
  low: "bg-slate-400",
};

export function TasksPanel({
  customerKey,
  tasks,
  users,
  currentUserId,
}: {
  customerKey: string;
  tasks: TaskView[];
  users: { id: number; name: string | null; email: string }[];
  currentUserId: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [type, setType] = useState("follow_up");
  const [priority, setPriority] = useState("normal");
  const [dueAt, setDueAt] = useState("");
  const [assignedUserId, setAssignedUserId] = useState(String(currentUserId));
  const [watchers, setWatchers] = useState<number[]>([]);
  const [pending, start] = useTransition();

  const userName = (id: number) => {
    const u = users.find((x) => x.id === id);
    return u?.name || u?.email || "Someone";
  };
  const toggleWatcher = (id: number) =>
    setWatchers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  function add() {
    if (!title.trim()) return;
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          type,
          priority,
          dueAt: dueAt || null,
          assignedUserId: assignedUserId ? Number(assignedUserId) : null,
          watchers,
        }),
      });
      if (res.ok) {
        setTitle("");
        setDueAt("");
        setWatchers([]);
        setOpen(false);
        toast.success("Task created");
        router.refresh();
      } else {
        toast.error("Could not create task");
      }
    });
  }

  function setStatus(t: TaskView, status: string) {
    start(async () => {
      const res = await fetch(`/api/tasks/${t.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        toast.success(status === "completed" ? "Task completed" : "Task updated");
        router.refresh();
      } else {
        toast.error("Could not update task");
      }
    });
  }

  // Captured once at mount (lazy init) — avoids calling an impure function during render.
  const [now] = useState(() => Date.now());

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold">Tasks &amp; reminders</h3>
        <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)} className="gap-1">
          <RiAddLine className="size-4" /> Add task
        </Button>
      </div>

      {open ? (
        <div className="space-y-2 rounded-lg border p-3">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Task title (e.g. Call about Lumi Eyes reorder)"
            className="w-full rounded-md border bg-background px-2 py-2 text-sm"
            autoFocus
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select value={type} onChange={(e) => setType(e.target.value)} className={fieldCls}>
              {TASK_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
            <select value={priority} onChange={(e) => setPriority(e.target.value)} className={fieldCls}>
              {TASK_PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>{p.label} priority</option>
              ))}
            </select>
            <input
              type="datetime-local"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className={fieldCls}
            />
            <select
              value={assignedUserId}
              onChange={(e) => setAssignedUserId(e.target.value)}
              className={fieldCls}
            >
              <option value="">Unassigned</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name || u.email}</option>
              ))}
            </select>
          </div>
          <div>
            <div className="mb-1 text-xs text-muted-foreground">Watchers — notified when the task is completed</div>
            {users.length ? (
              <div className="flex flex-wrap gap-1">
                {users.map((u) => {
                  const on = watchers.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggleWatcher(u.id)}
                      className={`rounded-full border px-2 py-0.5 text-xs transition-colors ${on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}
                    >
                      {u.name || u.email}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No team members to add.</p>
            )}
          </div>
          <div className="flex justify-end">
            <Button size="sm" onClick={add} disabled={pending || !title.trim()}>
              Create task
            </Button>
          </div>
        </div>
      ) : null}

      {tasks.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tasks yet.</p>
      ) : (
        <ul className="space-y-2">
          {tasks.map((t) => {
            const overdue = t.status === "open" && t.dueAt && new Date(t.dueAt).getTime() < now;
            const done = t.status !== "open";
            return (
              <li key={t.id} className={`rounded-lg border p-3 ${done ? "opacity-60" : ""}`}>
                <div className="flex items-start gap-2">
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${PRIORITY_DOT[t.priority] ?? "bg-slate-400"}`} />
                  <div className="min-w-0 flex-1">
                    <div className={`text-sm font-medium ${done ? "line-through" : ""}`}>{t.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant="outline">{taskTypeLabel(t.type)}</Badge>
                      {t.dueAt ? (
                        <span suppressHydrationWarning className={`inline-flex items-center gap-1 ${overdue ? "font-medium text-rose-600" : ""}`}>
                          <RiCalendarScheduleLine className="size-3" /> {overdue ? "Overdue " : "Due "}
                          {formatRelative(t.dueAt)}
                        </span>
                      ) : null}
                      {t.assigneeName ? <span>· {t.assigneeName}</span> : null}
                      {t.watchers && t.watchers.length ? (
                        <span
                          className="inline-flex items-center gap-1"
                          title={`Watching: ${t.watchers.map(userName).join(", ")}`}
                        >
                          <RiEyeLine className="size-3" /> {t.watchers.length}
                        </span>
                      ) : null}
                      {t.status === "cancelled" ? <span>· cancelled</span> : null}
                      {t.status === "completed" ? <span>· done</span> : null}
                    </div>
                  </div>
                  {t.status === "open" ? (
                    <div className="flex shrink-0 gap-1">
                      <button
                        title="Complete"
                        onClick={() => setStatus(t, "completed")}
                        disabled={pending}
                        className="rounded p-1 text-muted-foreground hover:bg-emerald-100 hover:text-emerald-700 dark:hover:bg-emerald-500/15"
                      >
                        <RiCheckLine className="size-4" />
                      </button>
                      <button
                        title="Cancel"
                        onClick={() => setStatus(t, "cancelled")}
                        disabled={pending}
                        className="rounded p-1 text-muted-foreground hover:bg-rose-100 hover:text-rose-700 dark:hover:bg-rose-500/15"
                      >
                        <RiCloseLine className="size-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setStatus(t, "open")}
                      disabled={pending}
                      className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
