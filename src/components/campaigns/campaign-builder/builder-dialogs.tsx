"use client";

import { Button } from "@/components/ui/button";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/modal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { RiPencilLine } from "@/lib/icons/remix-shim";
import { channelMeta } from "@/lib/channels";
import type { CampaignChannel } from "@/lib/campaigns/types";
import type { TemplateOpt } from "../builder/steps/channel-step";

/**
 * Every modal the wizard can raise: the two "this overwrites what you wrote"
 * confirmations, the rename box, and the final send confirmation.
 *
 * They are together because they share nothing with the stage and everything
 * with each other — each one exists to put a sentence between an irreversible
 * action and the click that starts it.
 */
export function BuilderDialogs({
  confirmInline,
  setConfirmInline,
  onDropDesign,
  pendingTemplate,
  setPendingTemplate,
  onLoadTemplate,
  body,
  subject,
  emailChannel,
  editingName,
  setEditingName,
  draftName,
  setDraftName,
  commitRename,
  confirmOpen,
  setConfirmOpen,
  sendMode,
  scheduledAt,
  reachable,
  channel,
  onSend,
}: {
  /** "Writing inline drops the saved design" — the one that cannot be undone. */
  confirmInline: boolean;
  setConfirmInline: (v: boolean) => void;
  onDropDesign: () => void;
  /** A template waiting on confirmation, because applying it overwrites. */
  pendingTemplate: TemplateOpt | null;
  setPendingTemplate: (t: TemplateOpt | null) => void;
  onLoadTemplate: (t: TemplateOpt) => void;
  /** Read only to phrase what is about to be overwritten. */
  body: string;
  subject: string;
  emailChannel: boolean;
  editingName: boolean;
  setEditingName: (v: boolean) => void;
  draftName: string;
  setDraftName: (v: string) => void;
  commitRename: () => void;
  confirmOpen: boolean;
  setConfirmOpen: (v: boolean) => void;
  sendMode: "now" | "later";
  scheduledAt: string;
  reachable: number | null;
  channel: CampaignChannel;
  onSend: (when: string | null) => void;
}) {
  return (
    <>
    <ConfirmDialog
      open={confirmInline}
      title="Replace the design with plain text?"
      confirmLabel="Edit here"
      destructive
      description={
        <span>
          This email was built in the visual designer, and the designer reopens that layout — not what you type here.
          Writing inline drops the saved design, and that can&rsquo;t be undone.
        </span>
      }
      onConfirm={onDropDesign}
      onClose={() => setConfirmInline(false)}
    />

    <ConfirmDialog
      open={Boolean(pendingTemplate)}
      title="Replace the message with this template?"
      confirmLabel="Replace"
      destructive
      description={
        <span>
          “{pendingTemplate?.name}” will overwrite{" "}
          {body.trim() ? (emailChannel ? "the email you've designed" : "the message you've written") : "your subject line"}
          {body.trim() && pendingTemplate?.subject && subject.trim() ? " and your subject line" : ""}. This can&rsquo;t be
          undone.
        </span>
      }
      onConfirm={() => {
        if (pendingTemplate) onLoadTemplate(pendingTemplate);
        setPendingTemplate(null);
      }}
      onClose={() => setPendingTemplate(null)}
    />

    <Modal open={editingName} onClose={() => setEditingName(false)} size="sm">
      <ModalHeader
        title="Rename campaign"
        description="Internal only — recipients never see it."
        onClose={() => setEditingName(false)}
      />
      <ModalBody>
        <div className="flex items-center gap-2">
          <input
            autoFocus
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") setEditingName(false);
            }}
            className="min-w-0 flex-1 rounded-lg border bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button size="sm" className="gap-1.5" onClick={commitRename}>
            <RiPencilLine className="size-4" /> Save
          </Button>
        </div>
      </ModalBody>
    </Modal>

    {/* Final confirmation (review is a step; this is just the last safety) */}
    <ConfirmDialog
      open={confirmOpen}
      title={sendMode === "later" ? "Schedule this campaign?" : "Send this campaign now?"}
      confirmLabel={sendMode === "later" ? "Confirm & schedule" : "Send now"}
      description={
        <span>
          {sendMode === "later" && scheduledAt
            ? `Scheduled for ${new Date(scheduledAt).toLocaleString()}. `
            : "Sending starts immediately. "}
          {reachable != null ? `About ${reachable} reachable recipients on ${channelMeta(channel).label}.` : ""}
        </span>
      }
      onConfirm={() => onSend(sendMode === "later" ? scheduledAt : null)}
      onClose={() => setConfirmOpen(false)}
    />
    </>
  );
}
