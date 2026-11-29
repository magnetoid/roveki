"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  RiLoader4Line,
  RiMapPinLine,
  RiUser3Line,
  RiTeamLine,
  RiLockLine,
  RiPencilLine,
  RiDeleteBinLine,
  RiExternalLinkLine,
  RiTimeLine,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { CALENDAR_KIND_META, type CalendarEvent } from "@/lib/calendar/calendar-meta";
import { TASK_PRIORITIES } from "@/lib/crm/constants";
import { RiCheckLine } from "@/lib/icons/remix-shim";
import { appLocale } from "@/lib/format";

const EVENT_KINDS = [
  { value: "meeting", label: "Meeting" },
  { value: "call", label: "Call" },
  { value: "visit", label: "Visit" },
  { value: "other", label: "Other" },
];

const inputCls =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

const pad = (n: number) => String(n).padStart(2, "0");
const toDateInput = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const toTimeInput = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function fmtRange(startIso: string, endIso?: string | null): string {
  // Locale pinned to match @/lib/format (en-GB) — the rest of the app renders
  // dates with those helpers, so this modal must not drift on non-GB browsers.
  const s = new Date(startIso);
  const dateStr = s.toLocaleDateString(appLocale(), { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const timeStr = s.toLocaleTimeString(appLocale(), { hour: "2-digit", minute: "2-digit" });
  if (endIso) {
    const e = new Date(endIso);
    const endStr = e.toLocaleTimeString(appLocale(), { hour: "2-digit", minute: "2-digit" });
    return `${dateStr} · ${timeStr} – ${endStr}`;
  }
  return `${dateStr} · ${timeStr}`;
}

/**
 * Detail popup for a calendar item. Real calendar events (kind "event") can be
 * edited/deleted inline; the derived items (tasks, follow-ups, automations, deals)
 * are read-only here with a link to where they're actually managed.
 */
export function EventDetailModal({
  event,
  onClose,
  onChanged,
}: {
  event: CalendarEvent | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const isEvent = event?.kind === "event";
  const isTask = event?.kind === "task";
  const dbId = event && isEvent ? Number(event.id.replace(/^event-/, "")) : null;
  const taskId = event && isTask ? Number(event.id.replace(/^task-/, "")) : null;

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Edit form state — seeded once from the event. The parent remounts this via a
  // `key` per event, so lazy initializers reseed on each new selection (no effect,
  // which keeps clear of the set-state-in-effect lint rule).
  const [title, setTitle] = useState(() => event?.title ?? "");
  const [kind, setKind] = useState(() => event?.eventKind || "meeting");
  const [date, setDate] = useState(() => (event ? toDateInput(event.date) : ""));
  const [startTime, setStartTime] = useState(() => (event ? toTimeInput(event.date) : ""));
  const [endTime, setEndTime] = useState(() => (event?.endsAt ? toTimeInput(event.endsAt) : ""));
  const [customerKey, setCustomerKey] = useState(() => event?.customerKey ?? "");
  const [location, setLocation] = useState(() => event?.location ?? "");
  const [notes, setNotes] = useState(() => event?.notes ?? "");
  const [visibility, setVisibility] = useState<"shared" | "private">(() => (event?.isPrivate ? "private" : "shared"));
  const [priority, setPriority] = useState(() => event?.priority || "normal");

  if (!event) return null;
  const meta = CALENDAR_KIND_META[event.kind];

  // While the delete confirm is stacked on top, Escape/backdrop must not also
  // dismiss this detail modal underneath it.
  const closeSelf = () => {
    if (!confirmingDelete) onClose();
  };

  async function save() {
    if (!title.trim()) return void toast.error("Give the event a title");
    if (!date || !startTime) return void toast.error("Pick a date and time");
    const startsAt = new Date(`${date}T${startTime}`);
    if (Number.isNaN(startsAt.getTime())) return void toast.error("Invalid date/time");
    const endsAt = endTime ? new Date(`${date}T${endTime}`) : null;
    if (endsAt && endsAt.getTime() <= startsAt.getTime()) return void toast.error("End time must be after the start");

    setSaving(true);
    try {
      const res = await fetch(`/api/events/${dbId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          kind,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt ? endsAt.toISOString() : null,
          customerKey: customerKey.trim() || null,
          location: location.trim() || null,
          notes: notes.trim() || null,
          visibility,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? "Could not save");
      toast.success("Event updated");
      onChanged?.();
      onClose();
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function saveTask() {
    if (!title.trim()) return void toast.error("Give the task a title");
    if (!date) return void toast.error("Pick a due date");
    // A time is optional — default to 09:00 so a date-only edit still lands sensibly.
    const dueAt = new Date(`${date}T${startTime || "09:00"}`);
    if (Number.isNaN(dueAt.getTime())) return void toast.error("Invalid due date/time");

    setSaving(true);
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: title.trim(), dueAt: dueAt.toISOString(), priority }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? "Could not save");
      toast.success("Task updated");
      onChanged?.();
      onClose();
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function completeTask() {
    setCompleting(true);
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "completed" }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? "Could not update");
      toast.success("Task completed");
      onChanged?.();
      onClose();
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update");
    } finally {
      setCompleting(false);
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      const res = await fetch(`/api/events/${dbId}`, { method: "DELETE" });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? "Could not delete");
      toast.success("Event deleted");
      onChanged?.();
      onClose();
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Modal open={!!event} onClose={closeSelf} size="lg" closeOnBackdrop={!confirmingDelete}>
      <ModalHeader
        title={
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn("size-2.5 shrink-0 rounded-full", meta.dot)} />
            <span className="truncate">{editing ? (isTask ? "Edit task" : "Edit event") : event.title}</span>
          </span>
        }
        onClose={closeSelf}
      />

      <ModalBody className="space-y-4">
        {!editing ? (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium", meta.chip)}>{meta.label}</span>
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                {event.isPrivate ? <RiLockLine className="size-3.5" /> : <RiTeamLine className="size-3.5" />}
                {event.isPrivate ? "Private" : "Company"}
              </span>
            </div>

            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2 text-muted-foreground">
                <RiTimeLine className="size-4 shrink-0" />
                <span className="text-foreground">{fmtRange(event.date, event.endsAt)}</span>
              </div>
              {event.location ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <RiMapPinLine className="size-4 shrink-0" />
                  <span className="text-foreground">{event.location}</span>
                </div>
              ) : null}
              {event.customerName || event.customerKey ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <RiUser3Line className="size-4 shrink-0" />
                  {event.customerKey ? (
                    <Link href={`/contacts/${encodeURIComponent(event.customerKey)}`} className="text-foreground hover:underline">
                      {event.customerName || event.customerKey}
                    </Link>
                  ) : (
                    <span className="text-foreground">{event.customerName}</span>
                  )}
                </div>
              ) : null}
            </div>

            {!isEvent && !isTask ? (
              <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                This is a {meta.label.toLowerCase()} shown on the calendar automatically. Manage it where it lives.
              </div>
            ) : null}
          </>
        ) : isTask ? (
          <>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Title *</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls + " mt-1"} autoFocus />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Due date *</label>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls + " mt-1"} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Time</label>
                <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={inputCls + " mt-1"} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Priority</label>
                <select value={priority} onChange={(e) => setPriority(e.target.value)} className={inputCls + " mt-1"}>
                  {TASK_PRIORITIES.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </>
        ) : (
          <>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Title *</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls + " mt-1"} autoFocus />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Type</label>
                <select value={kind} onChange={(e) => setKind(e.target.value)} className={inputCls + " mt-1"}>
                  {EVENT_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Date *</label>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls + " mt-1"} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Start *</label>
                  <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={inputCls + " mt-1"} />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">End</label>
                  <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={inputCls + " mt-1"} />
                </div>
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Customer email / key</label>
              <input value={customerKey} onChange={(e) => setCustomerKey(e.target.value)} placeholder="Optional" className={inputCls + " mt-1"} />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Location</label>
              <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Optional" className={inputCls + " mt-1"} />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Notes</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="Optional" className={inputCls + " mt-1 resize-y"} />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Calendar</label>
              <div className="mt-1 grid grid-cols-2 gap-2">
                {([
                  { v: "shared", Icon: RiTeamLine, label: "Company" },
                  { v: "private", Icon: RiLockLine, label: "Private" },
                ] as const).map(({ v, Icon, label }) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setVisibility(v)}
                    className={cn(
                      "flex items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                      visibility === v ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                    )}
                  >
                    <Icon className={cn("size-4 shrink-0", visibility === v ? "text-primary" : "text-muted-foreground")} />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </ModalBody>

      {/* Footer actions */}
      <ModalFooter className="justify-between bg-muted/40">
        {editing ? (
          <>
            <Button variant="ghost" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={isTask ? saveTask : save} disabled={saving}>
              {saving ? <RiLoader4Line className="size-4 animate-spin" /> : null} Save changes
            </Button>
          </>
        ) : isTask ? (
          <>
            <Button
              variant="ghost"
              className="text-emerald-600 hover:bg-emerald-500/10"
              onClick={completeTask}
              disabled={completing}
            >
              {completing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiCheckLine className="size-4" />} Mark done
            </Button>
            <div className="flex items-center gap-2">
              {event.href && event.href !== "#" ? (
                <Button render={<Link href={event.href} />} variant="outline">
                  <RiExternalLinkLine className="size-4" /> Open
                </Button>
              ) : null}
              <Button onClick={() => setEditing(true)}>
                <RiPencilLine className="size-4" /> Edit
              </Button>
            </div>
          </>
        ) : isEvent ? (
          <>
            <Button
              variant="ghost"
              className="text-destructive hover:bg-destructive/10"
              onClick={() => setConfirmingDelete(true)}
              disabled={deleting}
            >
              {deleting ? <RiLoader4Line className="size-4 animate-spin" /> : <RiDeleteBinLine className="size-4" />} Delete
            </Button>
            <Button onClick={() => setEditing(true)}>
              <RiPencilLine className="size-4" /> Edit
            </Button>
          </>
        ) : (
          <>
            <span />
            <Button render={<Link href={event.href} />} variant="outline">
              <RiExternalLinkLine className="size-4" /> Open
            </Button>
          </>
        )}
      </ModalFooter>

      <ConfirmDialog
        open={confirmingDelete}
        title="Delete this event?"
        description="This can't be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
        onClose={() => setConfirmingDelete(false)}
      />
    </Modal>
  );
}
