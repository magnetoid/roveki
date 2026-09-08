"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiCalendarCheckLine, RiDeleteBinLine, RiLockLine, RiPushpin2Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { RichText } from "@/components/ui/rich-text";
import { NOTE_TYPES, noteTypeLabel } from "@/lib/crm/constants";
import { formatDate, formatRelative } from "@/lib/format";
import type { NoteView } from "@/lib/crm/activity";

const fieldCls = "h-9 rounded-md border bg-background px-2 text-sm";

export function NotesPanel({
  customerKey,
  notes,
  currentUserId,
  isAdmin,
}: {
  customerKey: string;
  notes: NoteView[];
  currentUserId: number;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [type, setType] = useState("note");
  const [pinned, setPinned] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const [followUpAt, setFollowUpAt] = useState("");
  const [deleting, setDeleting] = useState<NoteView | null>(null);
  const [pending, start] = useTransition();

  function add() {
    if (!body.trim()) return;
    start(async () => {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, type, pinned, isPrivate, followUpAt: followUpAt || null }),
      });
      if (res.ok) {
        setBody("");
        setType("note");
        setPinned(false);
        setIsPrivate(false);
        setFollowUpAt("");
        setOpen(false);
        toast.success("Note added");
        router.refresh();
      } else {
        toast.error("Could not add note");
      }
    });
  }

  function togglePin(n: NoteView) {
    start(async () => {
      const res = await fetch(`/api/notes/${n.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: !n.pinned }),
      });
      if (res.ok) router.refresh();
    });
  }

  async function del(n: NoteView) {
    const res = await fetch(`/api/notes/${n.id}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("Note deleted");
      router.refresh();
    } else {
      toast.error("Could not delete");
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold">Notes</h3>
        <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)} className="gap-1">
          <RiAddLine className="size-4" /> Add note
        </Button>
      </div>

      {open ? (
        <div className="space-y-2 rounded-lg border p-3">
          <RichTextEditor value={body} onChange={setBody} placeholder="Write a note…" minHeight="4.5rem" />
          <p className="text-[11px] text-muted-foreground">Type @name to notify a teammate (bell + push).</p>
          <div className="flex flex-wrap items-center gap-3">
            <select value={type} onChange={(e) => setType(e.target.value)} className={fieldCls}>
              {NOTE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pin
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} /> Private
            </label>
            <label className="flex items-center gap-1.5 text-sm text-muted-foreground" title="Follow-up date">
              <RiCalendarCheckLine className="size-4" />
              <input
                type="date"
                value={followUpAt}
                onChange={(e) => setFollowUpAt(e.target.value)}
                className={fieldCls}
                aria-label="Follow-up date"
              />
            </label>
            <Button size="sm" onClick={add} disabled={pending || !body.trim()} className="ml-auto">
              Save
            </Button>
          </div>
        </div>
      ) : null}

      {notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No notes yet.</p>
      ) : (
        <ul className="space-y-2">
          {notes.map((n) => {
            const canEdit = n.authorId === currentUserId || isAdmin;
            return (
              <li key={n.id} className={`rounded-lg border p-3 ${n.pinned ? "border-amber-300 bg-amber-50/50 dark:bg-amber-500/5" : ""}`}>
                <div className="mb-1 flex items-center gap-2">
                  <Badge variant="outline">{noteTypeLabel(n.type)}</Badge>
                  {n.pinned ? <RiPushpin2Line className="size-3.5 text-amber-600" /> : null}
                  {n.isPrivate ? <RiLockLine className="size-3.5 text-muted-foreground" /> : null}
                  <span suppressHydrationWarning className="ml-auto text-xs text-muted-foreground">
                    {n.authorName ?? "—"} · {formatRelative(n.createdAt)}
                  </span>
                </div>
                <RichText html={n.body} className="text-sm" />
                {n.followUpAt ? (
                  <div className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-violet-50 px-1.5 py-0.5 text-xs font-medium text-violet-700 dark:bg-violet-950/30 dark:text-violet-300">
                    <RiCalendarCheckLine className="size-3.5" /> Follow up {formatDate(n.followUpAt)}
                  </div>
                ) : null}
                {canEdit ? (
                  <div className="mt-2 flex gap-2">
                    <button
                      onClick={() => togglePin(n)}
                      disabled={pending}
                      className="text-xs text-muted-foreground hover:text-foreground"
                    >
                      {n.pinned ? "Unpin" : "Pin"}
                    </button>
                    <button
                      onClick={() => setDeleting(n)}
                      disabled={pending}
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive"
                    >
                      <RiDeleteBinLine className="size-3" /> Delete
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this note?"
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (deleting) await del(deleting);
        }}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
