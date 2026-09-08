"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { RiInformationLine, RiLoader4Line, RiSendPlaneLine, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { channelMeta as chan, OUTBOUND_CHANNELS } from "@/lib/channels";
import { textToHtml, htmlToText } from "@/lib/html";
import { cn } from "@/lib/utils";
import { AiEditMenu } from "./ai-edit-menu";

export function ThreadComposer({
  customerKey,
  toAddress,
  channels,
  defaultChannel,
  sourceChannel,
  initialBody,
  initialChannel,
  onSent,
}: {
  customerKey: string | null;
  toAddress: string | null;
  channels: string[];
  defaultChannel: string;
  /** The conversation's native channel — used to explain the fallback when it
   * isn't a sendable channel (e.g. a live chat or a phone call). */
  sourceChannel: string;
  /** A copilot draft to prefill ("Use this draft"). The parent bumps the
   * composer `key` so this remounts with the draft as initial state — no
   * syncing effect (avoids set-state-in-effect). */
  initialBody?: string;
  initialChannel?: string;
  onSent: () => Promise<void>;
}) {
  // Initialised from defaultChannel (or a copilot-suggested channel); the parent
  // remounts this via `key` when the conversation, default channel, or an
  // injected draft changes — so no syncing effect is needed.
  const startChannel = initialChannel && channels.includes(initialChannel) ? initialChannel : defaultChannel;
  const [channel, setChannel] = useState(startChannel);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState(() =>
    initialBody ? (startChannel === "email" ? textToHtml(initialBody) : initialBody) : "",
  ); // HTML for email, plain for others
  const [sending, setSending] = useState(false);
  // Synchronous in-flight guard: the button's disabled={sending} can't stop two
  // rapid ⌘⏎ presses (state hasn't re-rendered between the keydowns), which would
  // POST twice and deliver the message to the customer twice.
  const sendingRef = useRef(false);
  const [drafting, setDrafting] = useState(false);

  const isEmail = channel === "email";

  async function draft() {
    if (!customerKey || drafting) return;
    setDrafting(true);
    try {
      const res = await fetch("/api/inbox/draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customerKey, channel }),
      });
      const d = (await res.json().catch(() => ({}))) as { draft?: string; text?: string; error?: string };
      const text = d.draft ?? d.text;
      if (!res.ok || !text) throw new Error(d.error ?? "Could not draft a reply");
      setBody(isEmail ? textToHtml(text) : text);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not draft a reply");
    } finally {
      setDrafting(false);
    }
  }

  async function send() {
    if (sendingRef.current) return; // already sending — ignore a double ⌘⏎
    const plain = isEmail ? htmlToText(body) : body;
    if (!plain.trim()) return toast.error("Write a message first");
    if (!customerKey && !toAddress) return toast.error("No recipient");
    sendingRef.current = true;
    setSending(true);
    try {
      const res = await fetch("/api/inbox/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerKey: customerKey ?? undefined,
          to: toAddress ?? undefined,
          channel,
          subject: isEmail ? subject || undefined : undefined,
          body: isEmail ? body : plain,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || d.ok === false) throw new Error(d.error ?? "Send failed");
      setBody("");
      setSubject("");
      toast.success("Sent");
      await onSent();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Send failed");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return (
    <div className="border-t bg-card p-2.5">
      {sourceChannel && !OUTBOUND_CHANNELS.includes(sourceChannel as (typeof OUTBOUND_CHANNELS)[number]) ? (
        <div className="mb-2 flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2 py-1.5 text-[11px] leading-snug text-amber-700 dark:text-amber-400">
          <RiInformationLine className="mt-px size-3.5 shrink-0" />
          <span>
            {chan(sourceChannel).label} messages can’t be sent from here — your reply will go out by {chan(channel).label}.
          </span>
        </div>
      ) : null}
      <div className="mb-2 flex flex-wrap items-center gap-1">
        {channels.map((c) => {
          const meta = chan(c);
          return (
            <button
              key={c}
              type="button"
              onClick={() => setChannel(c)}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors",
                channel === c ? "border-primary bg-primary/5 font-medium" : "border-border text-muted-foreground hover:bg-muted/50",
              )}
            >
              <meta.Icon className="size-3.5" /> {meta.label}
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-1">
          {customerKey ? (
            <Button variant="ghost" size="xs" onClick={draft} disabled={drafting}>
              {drafting ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiSparkling2Line className="size-3.5" />}
              Draft with AI
            </Button>
          ) : null}
          <AiEditMenu channel={channel} body={body} onBody={setBody} onSubject={setSubject} />
        </div>
      </div>

      {isEmail ? (
        <input
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Subject"
          className="mb-2 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : null}

      {isEmail ? (
        <RichTextEditor value={body} onChange={setBody} minHeight="6rem" placeholder="Write an email…" />
      ) : (
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={`Write a ${chan(channel).label} message…`}
          rows={3}
          className="w-full resize-none rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") send();
          }}
        />
      )}

      <div className="mt-2 flex items-center justify-between">
        <span className="text-[11px] text-muted-foreground">
          {chan(channel).label}
          {customerKey ? "" : " · ad-hoc recipient"} · ⌘⏎ to send
        </span>
        <Button size="sm" onClick={send} disabled={sending}>
          {sending ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiSendPlaneLine className="size-3.5" />}
          Send
        </Button>
      </div>
    </div>
  );
}
