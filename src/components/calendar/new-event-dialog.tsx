"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarIcon, LoaderCircleIcon, LockIcon, PlusIcon, UsersIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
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

function defaultDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Plain-React modal (no base-ui) that creates a real calendar event via POST /api/events. */
export function NewEventDialog({ onCreated }: { onCreated?: () => void }) {
  const router = useRouter();
  const uid = useId();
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
        <PlusIcon className="size-4" /> New event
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
                  <CalendarIcon className="size-4" /> New event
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
              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-title`} className="text-xs text-muted-foreground">Title *</Label>
                <Input
                  id={`${uid}-title`}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Intro call — Skin Clinic London"
                  autoFocus
                />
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
                <div className="grid gap-1.5">
                  <Label htmlFor={`${uid}-time`} className="text-xs text-muted-foreground">Time *</Label>
                  <Input id={`${uid}-time`} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                </div>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-duration`} className="text-xs text-muted-foreground">Duration</Label>
                <NativeSelect id={`${uid}-duration`} value={duration} onChange={(e) => setDuration(e.target.value)} className="w-full">
                  {DURATIONS.map((d) => (
                    <NativeSelectOption key={d.value} value={d.value}>
                      {d.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-customer`} className="text-xs text-muted-foreground">Customer email / key</Label>
                <Input
                  id={`${uid}-customer`}
                  value={customerKey}
                  onChange={(e) => setCustomerKey(e.target.value)}
                  placeholder="Optional — links the event to a customer profile"
                />
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-location`} className="text-xs text-muted-foreground">Location</Label>
                <Input
                  id={`${uid}-location`}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Optional — e.g. Zoom, office, clinic address"
                />
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-notes`} className="text-xs text-muted-foreground">Notes</Label>
                <Textarea
                  id={`${uid}-notes`}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder="Optional agenda / context"
                  className="min-h-20"
                />
              </div>

              <div className="grid gap-1.5">
                <Label className="text-xs text-muted-foreground">Calendar</Label>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    { v: "shared", Icon: UsersIcon, label: "Company", hint: "On the company calendar — the whole team sees it" },
                    { v: "private", Icon: LockIcon, label: "Private", hint: "Only you (and admins)" },
                  ] as const).map(({ v, Icon, label, hint }) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setVisibility(v)}
                      className={cn(
                        "flex items-start gap-2 rounded-md border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                        visibility === v ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                      )}
                    >
                      <Icon className={cn("mt-0.5 size-4 shrink-0", visibility === v ? "text-primary" : "text-muted-foreground")} />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{label}</span>
                        <span className="block text-xs text-muted-foreground">{hint}</span>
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
                {pending ? <LoaderCircleIcon className="size-4 animate-spin" /> : <PlusIcon className="size-4" />}
                Create event
              </Button>
            </ModalFooter>
            </form>
      </Modal>
    </>
  );
}
