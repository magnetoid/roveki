"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiCheckLine, RiCloseLine, RiEdit2Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { RichText } from "@/components/ui/rich-text";
import { APPROVAL_RAIL_EMPTY, approvalPreview } from "@/lib/automation/builder-copy";
import type { PendingActionView } from "@/lib/automation/store";

/**
 * The approval queue — one component, two widths.
 *
 * `variant="panel"` is the full modal / page list: the whole rendered email,
 * room for the channel badge, one row per draft. `variant="rail"` is the 300px
 * builder inspector, where the stored HTML body has to become a single stripped
 * line or the rail is unreadable. Forking it into a second component is how the
 * two drift apart on which ops exist and what they are called.
 *
 * The buttons are labelled for what they DO to the queue: Approve sends the
 * message, Skip resolves the draft without sending. "Skip" is also the API op
 * and the audited action (`automation.skip`) — a button labelled "Reject" over
 * an audit trail that says "skip" is two different stories about one click.
 */
export function ApprovalsPanel({
  actions,
  variant = "panel",
  limit,
  onSeeAll,
}: {
  actions: PendingActionView[];
  variant?: "panel" | "rail";
  /** Rail only: show at most this many, with a link to the rest. */
  limit?: number;
  onSeeAll?: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<PendingActionView | null>(null);
  const [editBody, setEditBody] = useState("");
  const [editSubject, setEditSubject] = useState("");
  // Approve SENDS. At rail size the button is 11px and a mis-click emails a
  // real customer, so it asks once before it does that.
  const [confirming, setConfirming] = useState<number | null>(null);

  function op(actionId: number, body: Record<string, unknown>, okMsg: string) {
    start(async () => {
      const res = await fetch(`/api/automations/approvals/${actionId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) {
        toast.success(okMsg);
        setEditing(null);
        router.refresh();
      } else toast.error(data.error ?? "Failed");
    });
  }

  function openEdit(a: PendingActionView) {
    setEditing(a);
    setEditBody(a.payload.body ?? "");
    setEditSubject(a.payload.subject ?? "");
  }

  // Both variants edit in the same dialog — a 300px rail is no place for a
  // rich-text editor, and two editors would be two chances to diverge.
  const editModal = (
    <Modal open={editing !== null} onClose={() => setEditing(null)} size="sm">
      <ModalHeader title="Edit message" onClose={() => setEditing(null)} />
      <ModalBody className="space-y-3">
        {editing?.channel === "email" ? (
          <input
            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
            placeholder="Subject"
            value={editSubject}
            onChange={(e) => setEditSubject(e.target.value)}
          />
        ) : null}
        <RichTextEditor value={editBody} onChange={setEditBody} minHeight="6rem" />
      </ModalBody>
      <ModalFooter>
        <Button variant="outline" onClick={() => setEditing(null)} disabled={pending}>
          Cancel
        </Button>
        <Button onClick={() => editing && op(editing.id, { op: "edit", subject: editSubject, body: editBody }, "Updated")} disabled={pending}>
          Save changes
        </Button>
      </ModalFooter>
    </Modal>
  );

  if (actions.length === 0) {
    return variant === "rail" ? (
      <p className="text-[12px] leading-[1.5] text-muted-foreground">{APPROVAL_RAIL_EMPTY}</p>
    ) : (
      <p className="py-10 text-center text-sm text-muted-foreground">Nothing awaiting approval.</p>
    );
  }

  if (variant === "rail") {
    const shown = limit ? actions.slice(0, limit) : actions;
    const hidden = actions.length - shown.length;
    return (
      <div className="flex flex-col gap-2.5">
        {shown.map((a) => (
          <div key={a.id} className="rounded-[8px] border p-2.5">
            <div className="truncate text-[12px] font-bold text-foreground">To {a.name ?? a.customerKey}</div>
            <div className="mt-[2px] text-[11.5px] leading-[1.5] text-muted-foreground">
              {a.payload.subject ? <span className="text-foreground">{a.payload.subject} — </span> : null}
              {approvalPreview(a.payload.body)}
            </div>
            <div className="mt-[7px] flex flex-wrap gap-1.5">
              {confirming === a.id ? (
                <>
                  <Button
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => {
                      setConfirming(null);
                      op(a.id, { op: "approve" }, "Sent");
                    }}
                    disabled={pending}
                  >
                    Send it
                  </Button>
                  <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => setConfirming(null)} disabled={pending}>
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    title="Send this message now"
                    onClick={() => setConfirming(a.id)}
                    disabled={pending}
                  >
                    Approve
                  </Button>
                  <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => openEdit(a)} disabled={pending}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[11px] text-muted-foreground"
                    title="Don't send this one; the contact carries on through the flow"
                    onClick={() => op(a.id, { op: "skip" }, "Skipped")}
                    disabled={pending}
                  >
                    Skip
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
        {hidden > 0 && onSeeAll ? (
          <button type="button" onClick={onSeeAll} className="self-start text-[12px] font-bold text-foreground hover:underline">
            See all {actions.length} &rarr;
          </button>
        ) : null}
        {editModal}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {actions.map((a) => (
        <div key={a.id} className="rounded-lg border bg-card p-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="font-medium">{a.name ?? a.customerKey}</span>
              <Badge variant="outline" className="uppercase">{a.channel}</Badge>
            </div>
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="outline" className="gap-1" onClick={() => openEdit(a)} disabled={pending}>
                <RiEdit2Line className="size-4" /> Edit
              </Button>
              <Button size="sm" variant="ghost" className="gap-1 text-muted-foreground" onClick={() => op(a.id, { op: "skip" }, "Skipped")} disabled={pending}>
                <RiCloseLine className="size-4" /> Skip
              </Button>
              <Button size="sm" className="gap-1" onClick={() => op(a.id, { op: "approve" }, "Sent")} disabled={pending}>
                <RiCheckLine className="size-4" /> Approve & send
              </Button>
            </div>
          </div>
          {a.payload.subject ? <div className="text-sm font-medium">{a.payload.subject}</div> : null}
          <div className="mt-1 text-sm text-muted-foreground">
            <RichText html={a.payload.body ?? ""} />
          </div>
        </div>
      ))}

      {editModal}
    </div>
  );
}
