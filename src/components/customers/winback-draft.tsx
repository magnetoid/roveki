"use client";

import { useState } from "react";
import { toast } from "sonner";
import { RiFileCopyLine, RiLoader4Line, RiSendPlaneLine, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { textToHtml, htmlToText } from "@/lib/html";

const INTENT =
  "Write a personalized win-back email to re-engage this lapsed customer. Acknowledge it's been a while, reference their past products/value, and give a warm reason to reorder (a friendly check-in or a small incentive). Concise British English, no placeholders.";

export function WinbackDraft({ customerKey, name }: { customerKey: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  async function generate() {
    setOpen(true);
    setLoading(true);
    setText("");
    try {
      const res = await fetch("/api/inbox/draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customerKey, channel: "email", intent: INTENT }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Draft failed");
      // The AI returns plain text; load it into the rich editor as HTML so
      // paragraphs/line breaks survive and the sent email is formatted.
      setText(textToHtml(d.draft ?? ""));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Draft failed");
      setOpen(false);
    } finally {
      setLoading(false);
    }
  }

  async function send() {
    setSending(true);
    try {
      const res = await fetch("/api/inbox/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customerKey, channel: "email", subject: "We'd love to see you back", body: text }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Send failed");
      toast.success("Win-back email sent");
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Send failed");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={generate}>
        <RiSparkling2Line className="size-3.5 text-violet-500" /> Draft win-back
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} size="lg">
        <ModalHeader title={`Win-back draft · ${name}`} onClose={() => setOpen(false)} />
        <ModalBody>
          {loading ? (
            <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
              <RiLoader4Line className="size-4 animate-spin" /> Writing a personalized win-back…
            </div>
          ) : (
            <RichTextEditor value={text} onChange={setText} minHeight="10rem" placeholder="Your win-back email…" />
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              navigator.clipboard?.writeText(htmlToText(text));
              toast.success("Copied");
            }}
            disabled={!text}
          >
            <RiFileCopyLine className="size-4" /> Copy
          </Button>
          <Button onClick={send} disabled={!text || sending}>
            {sending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />} Send email
          </Button>
        </ModalFooter>
      </Modal>
    </>
  );
}
