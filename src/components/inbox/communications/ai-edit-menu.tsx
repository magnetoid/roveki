"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { RiArrowDownSLine, RiLoader4Line, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { textToHtml, htmlToText } from "@/lib/html";

interface AiAction {
  label: string;
  mode: string;
  tone?: string;
}

const BODY_ACTIONS: AiAction[] = [
  { label: "Improve", mode: "rewrite" },
  { label: "Shorten", mode: "shorten" },
  { label: "Expand", mode: "expand" },
  { label: "Friendly tone", mode: "tone", tone: "friendly" },
  { label: "Formal tone", mode: "tone", tone: "formal" },
];

const SUBJECT_ACTION: AiAction = { label: "Suggest subject", mode: "subject" };

/** Compact "AI edit ▾" dropdown for the composers — revises the drafted body
 * (or suggests an email subject) via /api/inbox/compose. Renders nothing until
 * the body has content. Plain-React dropdown (no base-ui Menu — see memory). */
export function AiEditMenu({
  channel,
  body,
  onBody,
  onSubject,
  size = "xs",
}: {
  channel: string;
  /** Current body — HTML when the channel is email, plain text otherwise. */
  body: string;
  /** Receives the revised body (HTML for email, plain otherwise). */
  onBody: (next: string) => void;
  /** Email only — receives the suggested subject line. */
  onSubject?: (subject: string) => void;
  size?: "xs" | "sm";
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const isEmail = channel === "email";
  const plain = isEmail ? htmlToText(body) : body;

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Only offer edits once there is something to edit.
  if (!plain.trim()) return null;

  async function run(action: AiAction) {
    if (pending) return;
    setOpen(false);
    setPending(action.label);
    try {
      const res = await fetch("/api/inbox/compose", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: action.mode, tone: action.tone, text: plain, channel }),
      });
      const d = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!res.ok || !d.text) throw new Error(d.error ?? "AI edit failed");
      if (action.mode === "subject") onSubject?.(d.text.trim());
      else onBody(isEmail ? textToHtml(d.text) : d.text);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "AI edit failed");
    } finally {
      setPending(null);
    }
  }

  const actions = isEmail && onSubject ? [...BODY_ACTIONS, SUBJECT_ACTION] : BODY_ACTIONS;

  return (
    <div className="relative" ref={ref}>
      <Button
        variant="ghost"
        size={size}
        onClick={() => setOpen((o) => !o)}
        disabled={pending !== null}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {pending ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiSparkling2Line className="size-3.5" />}
        {pending ?? "AI edit"}
        <RiArrowDownSLine className={`size-3 transition-transform ${open ? "rotate-180" : ""}`} />
      </Button>
      {open ? (
        <div
          role="menu"
          className="absolute bottom-full right-0 z-50 mb-1 w-44 rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              role="menuitem"
              onClick={() => run(a)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
            >
              {a.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
