"use client";

import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { CheckIcon, CopyIcon, ListChecksIcon, LoaderCircleIcon, MailIcon, SendIcon, SparklesIcon, WandSparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { textToHtml, htmlToText } from "@/lib/html";
import { cn } from "@/lib/utils";
import type { CallView } from "@/lib/calls/calls";
import type { CallActionItem, CallFollowUp, CallSentiment } from "@/lib/calls/call-insight-types";

const SENTIMENT: Record<CallSentiment, { label: string; cls: string }> = {
  positive: { label: "Positive", cls: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" },
  neutral: { label: "Neutral", cls: "border-border text-muted-foreground" },
  negative: { label: "Negative", cls: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-400" },
};

const PRIORITY_DOT: Record<CallActionItem["priority"], string> = {
  high: "bg-rose-500",
  normal: "bg-foreground/60",
  low: "bg-muted-foreground/40",
};

async function copyDraft(subject: string, body: string) {
  try {
    await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`);
    toast.success("Copied to clipboard");
  } catch {
    toast.error("Could not copy to clipboard");
  }
}

/** Per-call AI insights: summary + sentiment, one-click action-item→task, and
 * a review-then-send follow-up email draft. Local mutations flow up through
 * `onUpdate` so the list survives the panel's polling refreshes. */
export function CallInsights({ call, onUpdate }: { call: CallView; onUpdate: (next: CallView) => void }) {
  const [analyzing, setAnalyzing] = useState(false);
  const [taskPending, setTaskPending] = useState<number | null>(null);
  const [draftOpen, setDraftOpen] = useState(false);
  const [draftExpanded, setDraftExpanded] = useState(false);

  async function analyze() {
    if (analyzing) return;
    setAnalyzing(true);
    try {
      const res = await fetch(`/api/calls/${call.id}/analyze`, { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; call?: CallView; error?: string };
      if (!res.ok || !d.call) throw new Error(d.error ?? "Analysis failed");
      onUpdate(d.call);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Analysis failed");
    } finally {
      setAnalyzing(false);
    }
  }

  async function addTask(index: number) {
    if (taskPending !== null) return;
    setTaskPending(index);
    try {
      const res = await fetch(`/api/calls/${call.id}/action-item`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ index }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; taskId?: number; error?: string };
      if (!res.ok || !d.taskId) throw new Error(d.error ?? "Could not create the task");
      onUpdate({
        ...call,
        aiActionItems: call.aiActionItems.map((it, i) => (i === index ? { ...it, taskId: d.taskId } : it)),
      });
      toast.success("Task created");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create the task");
    } finally {
      setTaskPending(null);
    }
  }

  const done = call.aiStatus === "done";
  const followUp = done ? call.aiFollowUp : null;

  return (
    <div className="mt-2 rounded-md border bg-muted/20 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <SparklesIcon className="size-3.5 text-muted-foreground" />
        <span className="text-xs font-medium">AI insights</span>

        {analyzing || call.aiStatus === "pending" ? (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <LoaderCircleIcon className="size-3.5 animate-spin" /> Analyzing…
          </span>
        ) : done ? (
          <>
            {call.aiSentiment ? (
              <span
                className={cn(
                  "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs",
                  SENTIMENT[call.aiSentiment].cls,
                )}
              >
                {SENTIMENT[call.aiSentiment].label}
              </span>
            ) : null}
            <Button variant="ghost" size="icon-xs" onClick={analyze} title="Re-run analysis">
              <WandSparklesIcon className="size-3" />
            </Button>
          </>
        ) : call.aiStatus === "failed" ? (
          <>
            <span className="text-xs text-muted-foreground">Analysis failed</span>
            <Button variant="outline" size="xs" onClick={analyze}>
              Retry
            </Button>
          </>
        ) : call.aiStatus === "unconfigured" ? (
          <span className="text-xs text-muted-foreground">
            Add an AI key in Settings → Connectors to analyze calls.
          </span>
        ) : (
          <Button variant="outline" size="xs" onClick={analyze}>
            <WandSparklesIcon className="size-3" /> Generate insights
          </Button>
        )}
      </div>

      {done && call.aiSummary ? <p className="mt-2 text-sm">{call.aiSummary}</p> : null}

      {done && call.aiActionItems.length > 0 ? (
        <div className="mt-2 space-y-1.5">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <ListChecksIcon className="size-3.5" /> Action items
          </p>
          {call.aiActionItems.map((it, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <span className={cn("size-1.5 shrink-0 rounded-full", PRIORITY_DOT[it.priority])} />
              <span className="min-w-0 flex-1 text-sm">{it.title}</span>
              <span className="text-xs text-muted-foreground">due in {it.dueInDays}d</span>
              {it.taskId ? (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <CheckIcon className="size-3" /> Task created
                </span>
              ) : (
                <Button variant="outline" size="xs" onClick={() => addTask(i)} disabled={taskPending !== null}>
                  {taskPending === i ? <LoaderCircleIcon className="size-3 animate-spin" /> : null}
                  Add task
                </Button>
              )}
            </div>
          ))}
        </div>
      ) : null}

      {followUp ? (
        <div className="mt-2 border-t pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <MailIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <button
              type="button"
              onClick={() => setDraftExpanded((v) => !v)}
              className="min-w-0 flex-1 truncate rounded-sm text-left text-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              title={draftExpanded ? "Hide draft" : "Show draft"}
            >
              <span className="text-muted-foreground">Follow-up draft:</span> {followUp.subject}
            </button>
            <Button variant="ghost" size="xs" onClick={() => copyDraft(followUp.subject, followUp.body)}>
              <CopyIcon className="size-3" /> Copy
            </Button>
            {call.customerKey ? (
              <Button variant="outline" size="xs" onClick={() => setDraftOpen(true)}>
                <SendIcon className="size-3" /> Review & send
              </Button>
            ) : null}
          </div>
          {draftExpanded ? (
            <p className="mt-1.5 whitespace-pre-wrap text-sm text-muted-foreground">{followUp.body}</p>
          ) : null}
          {!call.customerKey ? (
            <p className="mt-1 text-xs text-muted-foreground">Link this call to a customer to send directly.</p>
          ) : null}
        </div>
      ) : null}

      {draftOpen && followUp && call.customerKey ? (
        <FollowUpDialog
          customerKey={call.customerKey}
          draft={followUp}
          onClose={() => setDraftOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** Review-and-send modal for the drafted follow-up email. Edits are local, so
 * a poll refresh mid-review never clobbers what the user typed. */
function FollowUpDialog({
  customerKey,
  draft,
  onClose,
}: {
  customerKey: string;
  draft: CallFollowUp;
  onClose: () => void;
}) {
  const subjectId = useId();
  const [subject, setSubject] = useState(draft.subject);
  // The AI drafts plain text; load it into the rich editor as HTML so the sent
  // follow-up is formatted and line breaks survive.
  const [body, setBody] = useState(() => textToHtml(draft.body));
  const [pending, start] = useTransition();

  function send() {
    if (!subject.trim()) return toast.error("Enter a subject");
    if (!body.trim()) return toast.error("Enter the email body");
    start(async () => {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/message`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ channel: "email", subject: subject.trim(), body: body.trim() }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(d.error ?? "Could not send the email");
        toast.success("Follow-up sent");
        onClose();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not send the email");
      }
    });
  }

  return (
    <Modal open onClose={onClose} size="4xl">
      <ModalHeader title="Follow-up email" onClose={onClose} />

      <ModalBody className="space-y-3">
        <div className="grid gap-1.5">
          <Label htmlFor={subjectId} className="text-xs text-muted-foreground">Subject</Label>
          <Input id={subjectId} value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label className="text-xs text-muted-foreground">Body</Label>
          <div>
            <RichTextEditor value={body} onChange={setBody} minHeight="9rem" placeholder="Follow-up email…" />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Sends as email to {customerKey}</p>
      </ModalBody>

      <ModalFooter className="justify-between">
        <Button variant="ghost" size="sm" onClick={() => copyDraft(subject.trim(), htmlToText(body))}>
          <CopyIcon className="size-3.5" /> Copy
        </Button>
        <Button size="sm" onClick={send} disabled={pending}>
          {pending ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <SendIcon className="size-3.5" />}
          Send
        </Button>
      </ModalFooter>
    </Modal>
  );
}
