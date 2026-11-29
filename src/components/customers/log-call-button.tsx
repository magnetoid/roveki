"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiPhoneLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { CALL_OUTCOMES } from "@/lib/crm/constants";
import { cn } from "@/lib/utils";

/** datetime-local value for tomorrow 10:00 (local time). */
function defaultFollowUp(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Log a call that already happened against a contact — outcome + optional note
 * and follow-up task. Available to any staff member. */
export function LogCallButton({
  customerKey,
  contactName,
  contactPhone,
  iconOnly = false,
}: {
  customerKey: string;
  contactName: string;
  contactPhone: string | null;
  /** Compact, borderless phone icon (for inline row action groups). */
  iconOnly?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState("");
  const [note, setNote] = useState("");
  const [followUp, setFollowUp] = useState(false);
  const [followUpAt, setFollowUpAt] = useState("");
  const [pending, start] = useTransition();

  function reset() {
    setOutcome("");
    setNote("");
    setFollowUp(false);
    setFollowUpAt("");
  }

  function pickOutcome(v: string) {
    setOutcome(v);
    // "Call back" strongly implies a follow-up — pre-arm it.
    if (v === "call_back" && !followUp) {
      setFollowUp(true);
      if (!followUpAt) setFollowUpAt(defaultFollowUp());
    }
  }

  function save() {
    if (!outcome) return toast.error("Pick a call outcome.");
    start(async () => {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/call-log`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            outcome,
            note: note.trim() || undefined,
            followUpAt: followUp && followUpAt ? new Date(followUpAt).toISOString() : undefined,
            contactName,
            contactPhone,
          }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string; taskId?: number | null };
        if (!res.ok) throw new Error(d.error ?? "Could not log the call");
        toast.success(d.taskId ? "Call logged · follow-up task created" : "Call logged");
        setOpen(false);
        reset();
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not log the call");
      }
    });
  }

  return (
    <>
      {iconOnly ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Log a call"
          aria-label={`Log a call with ${contactName}`}
          className="inline-flex size-7 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
        >
          <RiPhoneLine className="size-3.5" />
        </button>
      ) : (
        <Button variant="outline" size="sm" className="gap-1" onClick={() => setOpen(true)}>
          <RiPhoneLine className="size-3.5" /> Log call
        </Button>
      )}
      {open ? (
        <Modal open onClose={() => !pending && setOpen(false)} size="md">
          <ModalHeader title="Log a call" description={contactName} onClose={() => !pending && setOpen(false)} />
          <ModalBody className="space-y-4">
            <div>
              <label className="text-xs font-medium text-muted-foreground">Outcome</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {CALL_OUTCOMES.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => pickOutcome(o.value)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                      outcome === o.value
                        ? cn(o.cls, "border-transparent ring-2 ring-primary/40")
                        : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-muted-foreground">Note (optional)</label>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                placeholder="What happened on the call?"
                className="mt-1 w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            <div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={followUp}
                  onChange={(e) => {
                    setFollowUp(e.target.checked);
                    if (e.target.checked && !followUpAt) setFollowUpAt(defaultFollowUp());
                  }}
                  className="accent-primary"
                />
                Create a follow-up task
              </label>
              {followUp ? (
                <input
                  type="datetime-local"
                  value={followUpAt}
                  onChange={(e) => setFollowUpAt(e.target.value)}
                  className="mt-1.5 rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              ) : null}
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={save} disabled={pending || !outcome}>
              {pending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiPhoneLine className="size-4" />}
              Log call
            </Button>
          </ModalFooter>
        </Modal>
      ) : null}
    </>
  );
}
