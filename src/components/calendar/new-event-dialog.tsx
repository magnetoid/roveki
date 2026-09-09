"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiCalendarEventLine, RiLoader4Line, RiTeamLine, RiLockLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { cn } from "@/lib/utils";

const EVENT_KINDS = [
  { value: "meeting", label: "Meeting" },
  { value: "call", label: "Call" },
  { value: "visit", label: "Visit" },
  { value: "other", label: "Other" },
];

const DURATIONS = [
  { value: "", label: "No end time" },
  { value: "15", label: "15 minutes" },
  { value: "30", label: "30 minutes" },
  { value: "45", label: "45 minutes" },
  { value: "60", label: "1 hour" },
  { value: "90", label: "1.5 hours" },
  { value: "120", label: "2 hours" },
  { value: "240", label: "4 hours" },
  { value: "480", label: "All day (8h)" },
];

const inputCls =
  "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

function defaultDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Plain-React modal (no base-ui) that creates a real calendar event via POST /api/events. */
export function NewEventDialog({ onCreated }: { onCreated?: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("meeting");
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState("09:00");
  const [duration, setDuration] = useState("60");
  const [customerKey, setCustomerKey] = useState("");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [visibility, setVisibility] = useState<"shared" | "private">("shared");

  function reset() {
    setTitle("");
    setKind("meeting");
    setDate(defaultDate());
    setTime("09:00");
    setDuration("60");
    setCustomerKey("");
    setLocation("");
    setNotes("");
    setVisibility("shared");
  }

  function submit() {
    if (!title.trim()) return void toast.error("Give the event a title");
    if (!date || !time) return void toast.error("Pick a date and time");
    const startsAt = new Date(`${date}T${time}`);
    if (Number.isNaN(startsAt.getTime())) return void toast.error("Invalid date/time");
    const minutes = duration ? Number(duration) : null;
    const endsAt = minutes ? new Date(startsAt.getTime() + minutes * 60_000) : null;

    start(async () => {
      try {
        const res = await fetch("/api/events", {
          method: "POST",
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
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error ?? "Could not create event");
        toast.success("Event created");
        reset();
        setOpen(false);
        onCreated?.();
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not create event");
      }
    });
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <RiAddLine className="size-4" /> New event
      </Button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="xl"
        // Once anything is typed, backdrop/Escape must not silently discard it.
        closeOnBackdrop={!(title || customerKey || location || notes)}
        closeOnEscape={!(title || customerKey || location || notes)}
      >
            <ModalHeader
              title={
                <span className="flex items-center gap-2">
                  <RiCalendarEventLine className="size-4" /> New event
                </span>
              }
              onClose={() => setOpen(false)}
            />
            <form
              className="contents"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
            <ModalBody className="space-y-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Title *</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Intro call — Skin Clinic London"
                  className={inputCls + " mt-1"}
                  autoFocus
                />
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
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Time *</label>
                  <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputCls + " mt-1"} />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Duration</label>
                <select value={duration} onChange={(e) => setDuration(e.target.value)} className={inputCls + " mt-1"}>
                  {DURATIONS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Customer email / key</label>
                <input
                  value={customerKey}
                  onChange={(e) => setCustomerKey(e.target.value)}
                  placeholder="Optional — links the event to a customer profile"
                  className={inputCls + " mt-1"}
                />
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Location</label>
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Optional — e.g. Zoom, office, clinic address"
                  className={inputCls + " mt-1"}
                />
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Notes</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder="Optional agenda / context"
                  className={inputCls + " mt-1 resize-y"}
                />
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Calendar</label>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {([
                    { v: "shared", Icon: RiTeamLine, label: "Company", hint: "On the company calendar — the whole team sees it" },
                    { v: "private", Icon: RiLockLine, label: "Private", hint: "Only you (and admins)" },
                  ] as const).map(({ v, Icon, label, hint }) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setVisibility(v)}
                      className={cn(
                        "flex items-start gap-2 rounded-md border px-3 py-2 text-left transition-colors",
                        visibility === v ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                      )}
                    >
                      <Icon className={cn("mt-0.5 size-4 shrink-0", visibility === v ? "text-primary" : "text-muted-foreground")} />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{label}</span>
                        <span className="block text-[11px] text-muted-foreground">{hint}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </ModalBody>

            <ModalFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiAddLine className="size-4" />}
                Create event
              </Button>
            </ModalFooter>
            </form>
      </Modal>
    </>
  );
}
