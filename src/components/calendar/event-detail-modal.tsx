"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckIcon, ClockIcon, ExternalLinkIcon, LoaderCircleIcon, LockIcon, MapPinIcon, PencilLineIcon, Trash2Icon, UserIcon, UsersIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { CALENDAR_KIND_META, type CalendarEvent } from "@/lib/calendar/calendar-meta";
import { TASK_PRIORITIES } from "@/lib/crm/constants";
import { appLocale } from "@/lib/format";

const EVENT_KINDS = [
  { value: "meeting", label: "Meeting" },
  { value: "call", label: "Call" },
  { value: "visit", label: "Visit" },
  { value: "other", label: "Other" },
];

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
  const uid = useId();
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
                {event.isPrivate ? <LockIcon className="size-3.5" /> : <UsersIcon className="size-3.5" />}
                {event.isPrivate ? "Private" : "Company"}
              </span>
            </div>

            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2 text-muted-foreground">
                <ClockIcon className="size-4 shrink-0" />
                <span className="text-foreground">{fmtRange(event.date, event.endsAt)}</span>
              </div>
              {event.location ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <MapPinIcon className="size-4 shrink-0" />
                  <span className="text-foreground">{event.location}</span>
                </div>
              ) : null}
              {event.customerName || event.customerKey ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <UserIcon className="size-4 shrink-0" />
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
            <div className="grid gap-1.5">
              <Label htmlFor={`${uid}-title`} className="text-xs text-muted-foreground">Title *</Label>
              <Input id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-date`} className="text-xs text-muted-foreground">Due date *</Label>
                <Input id={`${uid}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-time`} className="text-xs text-muted-foreground">Time</Label>
                <Input id={`${uid}-time`} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-priority`} className="text-xs text-muted-foreground">Priority</Label>
                <NativeSelect id={`${uid}-priority`} value={priority} onChange={(e) => setPriority(e.target.value)} className="w-full">
                  {TASK_PRIORITIES.map((p) => (
                    <NativeSelectOption key={p.value} value={p.value}>
                      {p.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="grid gap-1.5">
              <Label htmlFor={`${uid}-title`} className="text-xs text-muted-foreground">Title *</Label>
              <Input id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-kind`} className="text-xs text-muted-foreground">Type</Label>
                <NativeSelect id={`${uid}-kind`} value={kind} onChange={(e) => setKind(e.target.value)} className="w-full">
                  {EVENT_KINDS.map((k) => (
                    <NativeSelectOption key={k.value} value={k.value}>
                      {k.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-date`} className="text-xs text-muted-foreground">Date *</Label>
                <Input id={`${uid}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="grid gap-1.5">
                  <Label htmlFor={`${uid}-start`} className="text-xs text-muted-foreground">Start *</Label>
                  <Input id={`${uid}-start`} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`${uid}-end`} className="text-xs text-muted-foreground">End</Label>
                  <Input id={`${uid}-end`} type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
                </div>
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${uid}-customer`} className="text-xs text-muted-foreground">Customer email / key</Label>
              <Input id={`${uid}-customer`} value={customerKey} onChange={(e) => setCustomerKey(e.target.value)} placeholder="Optional" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${uid}-location`} className="text-xs text-muted-foreground">Location</Label>
              <Input id={`${uid}-location`} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Optional" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${uid}-notes`} className="text-xs text-muted-foreground">Notes</Label>
              <Textarea id={`${uid}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="Optional" className="min-h-20" />
            </div>
            <div className="grid gap-1.5">
              <Label className="text-xs text-muted-foreground">Calendar</Label>
              <div className="grid grid-cols-2 gap-2">
                {([
                  { v: "shared", Icon: UsersIcon, label: "Company" },
                  { v: "private", Icon: LockIcon, label: "Private" },
                ] as const).map(({ v, Icon, label }) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setVisibility(v)}
                    className={cn(
                      "flex items-center gap-2 rounded-md border px-3 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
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
      <ModalFooter className="justify-between">
        {editing ? (
          <>
            <Button variant="ghost" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={isTask ? saveTask : save} disabled={saving}>
              {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : null} Save changes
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
              {completing ? <LoaderCircleIcon className="size-4 animate-spin" /> : <CheckIcon className="size-4" />} Mark done
            </Button>
            <div className="flex items-center gap-2">
              {event.href && event.href !== "#" ? (
                <Button render={<Link href={event.href} />} variant="outline">
                  <ExternalLinkIcon className="size-4" /> Open
                </Button>
              ) : null}
              <Button onClick={() => setEditing(true)}>
                <PencilLineIcon className="size-4" /> Edit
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
              {deleting ? <LoaderCircleIcon className="size-4 animate-spin" /> : <Trash2Icon className="size-4" />} Delete
            </Button>
            <Button onClick={() => setEditing(true)}>
              <PencilLineIcon className="size-4" /> Edit
            </Button>
          </>
        ) : (
          <>
            <span />
            <Button render={<Link href={event.href} />} variant="outline">
              <ExternalLinkIcon className="size-4" /> Open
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
