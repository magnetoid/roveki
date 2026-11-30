"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ChevronDownIcon, LoaderCircleIcon, SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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
 * the body has content. */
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
  const [pending, setPending] = useState<string | null>(null);

  const isEmail = channel === "email";
  const plain = isEmail ? htmlToText(body) : body;

  // Only offer edits once there is something to edit.
  if (!plain.trim()) return null;

  async function run(action: AiAction) {
    if (pending) return;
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
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size={size}
            disabled={pending !== null}
            className="data-popup-open:[&>svg:last-child]:rotate-180"
          />
        }
      >
        {pending ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <SparklesIcon className="size-3.5" />}
        {pending ?? "AI edit"}
        <ChevronDownIcon className="size-3 transition-transform" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="w-44">
        {actions.map((a) => (
          <DropdownMenuItem key={a.label} onClick={() => run(a)}>
            {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
