"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiStickyNoteLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { MentionTextarea } from "@/components/notes/mention-textarea";
import { NOTE_TYPES } from "@/lib/crm/constants";

/** What the note is attached to. `label` is shown while composing; the server
 * re-derives the display label for /notes from entityType + entityId. In this CRM
 * leads and email threads are contacts, so `contact` covers those too. */
export interface QuickNoteEntity {
  type: "contact" | "deal" | "company" | "automation";
  id: string;
  label: string;
}

const ENTITY_NOUN: Record<QuickNoteEntity["type"], string> = {
  contact: "contact",
  deal: "deal",
  company: "company",
  automation: "automation",
};

const inputCls =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

type BtnVariant = "default" | "outline" | "secondary" | "ghost";
type BtnSize = "default" | "xs" | "sm" | "lg" | "icon-sm";

/**
 * A "quick note" trigger + modal, usable anywhere. Pass `entity` to attach the
 * note to the thing being viewed (contact / deal / company / automation); omit it
 * for a standalone note. Every note lands on the central /notes page.
 */
export function QuickNoteButton({
  entity,
  variant = "outline",
  size = "sm",
  label = "Add note",
  iconOnly = false,
  className,
}: {
  entity?: QuickNoteEntity;
  variant?: BtnVariant;
  size?: BtnSize;
  label?: string;
  iconOnly?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} size={size} className={className} title={label} onClick={() => setOpen(true)}>
        <RiStickyNoteLine className="size-4" />
        {iconOnly ? <span className="sr-only">{label}</span> : label}
      </Button>
      <QuickNoteModal open={open} onClose={() => setOpen(false)} entity={entity} />
    </>
  );
}

function QuickNoteModal({
  open,
  onClose,
  entity,
}: {
  open: boolean;
  onClose: () => void;
  entity?: QuickNoteEntity;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [type, setType] = useState("note");
  const [isPrivate, setIsPrivate] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [followUp, setFollowUp] = useState("");
  const [saving, setSaving] = useState(false);

  function reset() {
    setBody("");
    setType("note");
    setIsPrivate(false);
    setPinned(false);
    setFollowUp("");
  }

  async function save() {
    const text = body.trim();
    if (!text) {
      toast.error("Write something first.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          entityType: entity?.type ?? null,
          entityId: entity?.id ?? null,
          type,
          body: text,
          pinned,
          isPrivate,
          followUpAt: followUp || null,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(j.error || "Couldn't save the note.");
        return;
      }
      toast.success(entity ? `Note added to ${entity.label}` : "Note saved");
      reset();
      onClose();
      router.refresh();
    } catch {
      toast.error("Couldn't save the note.");
    } finally {
      setSaving(false);
    }
  }

  return (
    // A typed-but-unsaved note must survive a stray backdrop click / Escape.
    <Modal open={open} onClose={() => !saving && onClose()} size="lg" closeOnBackdrop={!body} closeOnEscape={!body}>
      <ModalHeader
        title={entity ? `Note on this ${ENTITY_NOUN[entity.type]}` : "Add note"}
        onClose={() => !saving && onClose()}
      />

      <ModalBody className="space-y-4">
        {entity ? (
          <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
            <RiStickyNoteLine className="size-4 shrink-0 text-muted-foreground" />
            <span className="text-muted-foreground">Attaching to</span>
            <span className="truncate font-medium text-foreground">{entity.label}</span>
          </div>
        ) : null}

        <div>
          <label className="text-xs font-medium text-muted-foreground">Note *</label>
          <MentionTextarea
            value={body}
            onChange={setBody}
            placeholder="What happened, what to remember, what's next… (@name notifies a teammate)"
            rows={5}
            className={inputCls + " mt-1 resize-y"}
            autoFocus
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="text-xs font-medium text-muted-foreground">Type</label>
            <select value={type} onChange={(e) => setType(e.target.value)} className={inputCls + " mt-1"}>
              {NOTE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Visibility</label>
            <select
              value={isPrivate ? "personal" : "shared"}
              onChange={(e) => setIsPrivate(e.target.value === "personal")}
              className={inputCls + " mt-1"}
            >
              <option value="shared">Shared — whole team sees it</option>
              <option value="personal">Personal — only you</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="text-xs font-medium text-muted-foreground">Follow-up date (optional)</label>
            <input
              type="date"
              value={followUp}
              onChange={(e) => setFollowUp(e.target.value)}
              className={inputCls + " mt-1"}
            />
          </div>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} className="size-4" />
            Pin to top
          </label>
        </div>
      </ModalBody>

      <ModalFooter className="bg-muted/40">
        <Button variant="ghost" onClick={() => !saving && onClose()} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={save} disabled={saving || !body.trim()}>
          {saving ? <RiLoader4Line className="size-4 animate-spin" /> : <RiStickyNoteLine className="size-4" />}
          Save note
        </Button>
      </ModalFooter>
    </Modal>
  );
}
