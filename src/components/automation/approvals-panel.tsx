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
import type { PendingActionView } from "@/lib/automation/store";

export function ApprovalsPanel({ actions }: { actions: PendingActionView[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<PendingActionView | null>(null);
  const [editBody, setEditBody] = useState("");
  const [editSubject, setEditSubject] = useState("");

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

  if (actions.length === 0) {
    return <p className="py-10 text-center text-sm text-muted-foreground">Nothing awaiting approval.</p>;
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
    </div>
  );
}
