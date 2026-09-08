"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { RiCameraLine, RiInformationLine, RiLoader4Line, RiSendPlaneLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/modal";
import { snapshotLogs } from "@/lib/feedback/console-buffer";
import { collectFeedbackContext } from "@/lib/feedback/collect-context";
import type { FeedbackContext } from "@/lib/feedback/types";
import { beginCapture, readCapture, readCaptureServer, subscribeCapture } from "@/lib/feedback/capture-store";

const TYPES = [
  { value: "bug", label: "Bug — something is broken" },
  { value: "issue", label: "Issue — something is wrong or confusing" },
  { value: "recommendation", label: "Recommendation — an idea or improvement" },
] as const;

const PRIORITIES = [
  { value: "low", label: "Low — minor / whenever" },
  { value: "normal", label: "Normal" },
  { value: "high", label: "High — hurts daily work" },
  { value: "urgent", label: "Urgent — blocking / broken for everyone" },
] as const;

const inputCls =
  "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

/** The screenshot is taken AUTOMATICALLY: the avatar menu's "Send feedback"
 * click calls beginCapture() before opening this modal, and we read the result
 * from the capture store (useSyncExternalStore — no setState-in-effect). The rest
 * of the environment (URL, viewport, build, theme…) is snapshotted on mount so an
 * admin can reproduce the report without a back-and-forth. */
export function FeedbackModal({ open, onClose, appVersion }: { open: boolean; onClose: () => void; appVersion?: string }) {
  const pathname = usePathname();
  const [type, setType] = useState<string>("bug");
  const [priority, setPriority] = useState<string>("normal");
  const [body, setBody] = useState("");
  const [includeLogs, setIncludeLogs] = useState(true);
  const [removed, setRemoved] = useState(false); // user explicitly dropped the shot
  const [sending, setSending] = useState(false);
  const [ctx, setCtx] = useState<FeedbackContext | null>(null);

  const cap = useSyncExternalStore(subscribeCapture, readCapture, readCaptureServer);
  const capturing = cap.status === "capturing";
  const shot = removed ? null : cap.shot;

  // Snapshot the browser environment after mount (window/DOM aren't available
  // during SSR; deferred set keeps it out of the effect body per lint rules).
  useEffect(() => {
    const t = setTimeout(() => setCtx(collectFeedbackContext(appVersion)), 0);
    return () => clearTimeout(t);
  }, [appVersion]);

  function retake() {
    setRemoved(false);
    beginCapture();
  }

  async function submit() {
    if (!body.trim()) return toast.error("Tell us what happened first.");
    setSending(true);
    try {
      const context = ctx ?? collectFeedbackContext(appVersion);
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type,
          priority,
          body: body.trim(),
          page: pathname,
          logs: includeLogs ? snapshotLogs() : null,
          screenshot: shot,
          context,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? "Could not send feedback");
      toast.success("Feedback sent — thank you!");
      setBody("");
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not send feedback");
    } finally {
      setSending(false);
    }
  }

  const screenLine = ctx?.viewport
    ? [`${ctx.viewport.w}×${ctx.viewport.h}`, ctx.theme, ctx.timezone].filter(Boolean).join(" · ")
    : null;

  return (
    <Modal open={open} onClose={() => !sending && onClose()} size="lg" panelClassName="p-0">
      <ModalHeader
        title="Send feedback"
        description="Goes straight to the admins, with the page and technical context attached so they can act on it fast."
        onClose={() => !sending && onClose()}
      />

      <ModalBody className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="text-xs font-medium text-muted-foreground">What kind of feedback?</label>
            <select value={type} onChange={(e) => setType(e.target.value)} className={inputCls + " mt-1"}>
              {TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Priority</label>
            <select value={priority} onChange={(e) => setPriority(e.target.value)} className={inputCls + " mt-1"}>
              {PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-muted-foreground">What happened? *</label>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Describe it — what you did, what you expected, what you got…"
            rows={5}
            className={inputCls + " mt-1 resize-y"}
            autoFocus
          />
        </div>

        <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <RiInformationLine className="size-3.5" /> Attached automatically to help us reproduce it
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">Page</dt>
            <dd className="truncate font-mono text-[11px]" title={ctx?.url ?? pathname}>
              {ctx?.url ?? pathname}
            </dd>
            <dt className="text-muted-foreground">Screen</dt>
            <dd className="text-muted-foreground">{screenLine ?? "measuring…"}</dd>
            <dt className="text-muted-foreground">Build</dt>
            <dd className="font-mono text-[11px] text-muted-foreground">{ctx?.appVersion ?? appVersion ?? "—"}</dd>
          </dl>

          <div className="flex items-center gap-2 border-t pt-2.5">
            <Button variant="outline" size="xs" onClick={retake} disabled={capturing}>
              {capturing ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiCameraLine className="size-3.5" />}
              Retake
            </Button>
            {capturing ? (
              <span className="text-xs text-muted-foreground">Capturing the screen…</span>
            ) : shot ? (
              <span className="flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- data-URL preview */}
                <img src={shot} alt="Screenshot preview" className="h-10 rounded border" />
                <span className="text-xs text-muted-foreground">Screenshot attached</span>
                <button
                  type="button"
                  className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  onClick={() => setRemoved(true)}
                >
                  Remove
                </button>
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">No screenshot attached.</span>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={includeLogs} onChange={(e) => setIncludeLogs(e.target.checked)} />
            Attach recent console logs <span className="text-xs text-muted-foreground">(errors/warnings from this session)</span>
          </label>
        </div>
      </ModalBody>

      <div className="flex shrink-0 items-center justify-end border-t bg-muted/20 px-4 py-3">
        <Button size="sm" onClick={submit} disabled={sending}>
          {sending ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiSendPlaneLine className="size-3.5" />}
          Send feedback
        </Button>
      </div>
    </Modal>
  );
}
