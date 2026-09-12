"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { RichText } from "@/components/ui/rich-text";
import { DraftCard } from "@/components/briefing/primitives";
import { TONE_TEXT } from "@/components/briefing/tone";
import { APPROVAL_RAIL_EMPTY, approvalPreview } from "@/lib/automation/builder-copy";
import {
  APPROVALS_EMPTY_BODY,
  APPROVALS_EMPTY_TITLE,
  bulkApproveCount,
  bulkApproveLabel,
  bulkConfirm,
  bulkOutcome,
  draftStatus,
  orderContext,
} from "@/lib/automation/approvals-copy";
import type { ApprovalRow } from "@/lib/automation/approvals-queue";

/**
 * The approval queue — one component, three widths.
 *
 * `variant="panel"` is the full list: the whole rendered email, a header strip
 * naming the flow, the channel and the recipient, and one card per draft.
 * `variant="rail"` is the 300px builder inspector, where the stored HTML body
 * has to become a single stripped line or the rail is unreadable. Forking it
 * into a second component is how the two drift apart on which ops exist and
 * what they are called.
 *
 * The third width is not a variant but a set of props: the standalone
 * /automation/approvals page turns on the flow name, the reviewer's order
 * context, bulk approve and the long empty state, while the builder's Approvals
 * modal leaves all four off — there the flow IS the page subject, so repeating
 * its name on every card and re-explaining what an approval queue is would be
 * noise. Same component, because it is the same queue and the same four ops.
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
  showAutomationName = false,
  showApproveAll = false,
  emptyVariant = "panel",
}: {
  actions: ApprovalRow[];
  variant?: "panel" | "rail";
  /** Rail only: show at most this many, with a link to the rest. */
  limit?: number;
  onSeeAll?: () => void;
  /** Print the drafting flow's name on each card. Off inside the builder. */
  showAutomationName?: boolean;
  /** Offer bulk approve above the list. Off inside the builder. */
  showApproveAll?: boolean;
  /** "page" explains how drafts get here; "panel" is a terse one-liner. */
  emptyVariant?: "page" | "panel";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<ApprovalRow | null>(null);
  const [editBody, setEditBody] = useState("");
  const [editSubject, setEditSubject] = useState("");
  // Approve SENDS. At rail size the button is 11px and a mis-click emails a
  // real customer, so it asks once before it does that.
  const [confirming, setConfirming] = useState<number | null>(null);
  // Approve all dispatches a batch of real emails, so it asks in a dialog rather
  // than inline — there is no undo on the far side of it.
  const [confirmingAll, setConfirmingAll] = useState(false);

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

  /** Bulk approve. The server decides the outcome of each row — consent and the
   *  cap are re-checked per action — so the toast reports what came back rather
   *  than assuming the batch went out. */
  function approveAll() {
    setConfirmingAll(false);
    start(async () => {
      const res = await fetch("/api/automations/approvals/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionIds: actions.slice(0, bulkApproveCount(actions.length)).map((a) => a.id) }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        sent?: number;
        skipped?: number;
        failed?: number;
        errors?: string[];
      };
      if (!res.ok) {
        toast.error(data.error ?? "Failed");
        // Refresh anyway. The route sends sequentially, so a failure on row 9
        // leaves rows 1-8 already sent; returning without this left those eight
        // drafts on screen, inviting someone to approve them a second time.
        router.refresh();
        return;
      }
      const outcome = bulkOutcome({ sent: data.sent ?? 0, skipped: data.skipped ?? 0, failed: data.failed ?? 0 });
      // A batch where nothing sent is not a success, however it is worded.
      const notify = (data.sent ?? 0) > 0 ? toast.success : toast.error;
      notify(outcome, data.errors?.length ? { description: data.errors[0] } : undefined);
      router.refresh();
    });
  }

  function openEdit(a: ApprovalRow) {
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
    if (variant === "rail") return <p className="text-[12px] leading-[1.5] text-muted-foreground">{APPROVAL_RAIL_EMPTY}</p>;
    if (emptyVariant === "panel") return <p className="py-10 text-center text-sm text-muted-foreground">{APPROVALS_EMPTY_TITLE}</p>;
    return (
      <div className="flex flex-col items-center gap-2 rounded-[10px] border bg-card px-6 py-10 text-center">
        <p className="text-[14px] font-bold text-foreground">{APPROVALS_EMPTY_TITLE}</p>
        <p className="max-w-md text-[12.5px] leading-[1.6] text-muted-foreground">{APPROVALS_EMPTY_BODY}</p>
        <Link href="/automation" className="mt-1 text-[12.5px] font-bold text-foreground hover:underline">
          Open Automations &rarr;
        </Link>
      </div>
    );
  }

  if (variant === "rail") {
    const shown = limit ? actions.slice(0, limit) : actions;
    const hidden = actions.length - shown.length;
    return (
      <div className="flex flex-col gap-2.5">
        {shown.map((a) => (
          <div key={a.id} className="rounded-[7px] border p-2.5">
            <div className="truncate text-[12px] font-bold text-foreground">To {a.company ?? a.name ?? a.customerKey}</div>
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
      {showApproveAll && actions.length > 1 ? (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => setConfirmingAll(true)} disabled={pending}>
            {bulkApproveLabel(actions.length)}
          </Button>
        </div>
      ) : null}

      {actions.map((a) => {
        // Consent and age are both server-measured: the flags come off the local
        // mirrors in one query, and waitedDays is stamped there too so nothing
        // here reads the clock mid-render. The builder's mount measures neither,
        // and gets no status rather than a confident "waiting since today".
        const status = a.waitedDays === undefined ? null : draftStatus({ block: a.block ?? null, waitedDays: a.waitedDays });
        return (
          <DraftCard
            key={a.id}
            source={showAutomationName ? a.automationName : undefined}
            channelPhrase={a.channel ?? "message"}
            recipientLabel={a.company ?? a.name ?? a.customerKey}
            recipientHref={`/contacts/${encodeURIComponent(a.customerKey)}`}
            status={status?.text}
            statusTone={status?.tone}
            meta={
              a.paidOrders === undefined ? null : (
                <>
                  {orderContext({ paidOrders: a.paidOrders, spend: a.spend ?? "—", lastOrder: a.lastOrder ?? null })}
                  {a.paidOrders > 0 ? (
                    <>
                      {" · "}
                      <Link href={`/contacts/${encodeURIComponent(a.customerKey)}`} className="font-bold text-foreground hover:underline">
                        See history
                      </Link>
                    </>
                  ) : null}
                </>
              )
            }
            actions={
              <>
                {/* Approve leads, because clearing the queue is what the screen is
                    for — Edit and Skip are the exceptions to that. */}
                <Button
                  size="sm"
                  className="bg-foreground text-background hover:bg-foreground/85"
                  onClick={() => op(a.id, { op: "approve" }, "Sent")}
                  disabled={pending}
                >
                  Approve &amp; send
                </Button>
                <Button size="sm" variant="outline" onClick={() => openEdit(a)} disabled={pending}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={TONE_TEXT.risk}
                  title="Don't send this one; the contact carries on through the flow"
                  onClick={() => op(a.id, { op: "skip" }, "Skipped")}
                  disabled={pending}
                >
                  Skip
                </Button>
              </>
            }
          >
            {a.channel === "email" && a.payload.subject ? (
              <div className="text-[12px] text-muted-foreground">
                Subject: <span className="font-bold text-foreground">{a.payload.subject}</span>
              </div>
            ) : null}
            {/* The body is a merge-field template the operator wrote, expanded by
                renderTemplate() — not model output, and never described as such. */}
            <RichText html={a.payload.body ?? ""} className="mt-1.5 text-[12.5px] leading-[1.6] text-muted-foreground" />
          </DraftCard>
        );
      })}

      <Modal open={confirmingAll} onClose={() => setConfirmingAll(false)} size="sm">
        <ModalHeader title="Approve and send" onClose={() => setConfirmingAll(false)} />
        <ModalBody>
          <p className="text-sm leading-[1.6] text-muted-foreground">{bulkConfirm(bulkApproveCount(actions.length))}</p>
        </ModalBody>
        <ModalFooter>
          <Button variant="outline" onClick={() => setConfirmingAll(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={approveAll} disabled={pending}>
            Send them
          </Button>
        </ModalFooter>
      </Modal>

      {editModal}
    </div>
  );
}
