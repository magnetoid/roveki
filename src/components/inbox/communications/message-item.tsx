"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRightIcon, CheckIcon, CircleAlertIcon, ClockIcon, LockIcon, UsersIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RichText } from "@/components/ui/rich-text";
import { formatRelative, dayLabel } from "@/lib/format";
import { callDuration } from "@/lib/messaging/inbox-copy";
import { channelMeta as chan } from "@/lib/channels";
import { htmlToText, splitQuotedEmail } from "@/lib/html";
import { cn } from "@/lib/utils";
import type { ThreadMessage } from "@/lib/messaging/inbox";
import { EmailHtml } from "./email-html";

function DeliveryStatus({ status }: { status: string }) {
  if (status === "failed") return <CircleAlertIcon className="size-3 text-rose-500" />;
  if (status === "queued") return <ClockIcon className="size-3 text-muted-foreground" />;
  return <CheckIcon className="size-3 text-muted-foreground" />;
}

/** Collapsible quoted reply history for an email — hidden by default so the
 * thread shows only the new content; click to expand the quoted chain. */
function QuotedToggle({ html }: { html: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="rounded border px-1.5 py-0.5 text-xs leading-none text-muted-foreground transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-expanded={open}
        title={open ? "Hide quoted text" : "Show quoted text"}
      >
        {open ? "Hide quoted text" : "•••"}
      </button>
      {open ? (
        <RichText html={html} className="mt-1.5 border-l-2 border-border pl-2.5 text-sm text-muted-foreground" />
      ) : null}
    </div>
  );
}

/** Email body: a rich sandboxed HTML preview when the original HTML was kept,
 * with a toggle to the plain-text version; older text-only emails fall back to
 * the sanitized RichText + collapsible quoted history. */
function EmailBody({ m }: { m: ThreadMessage }) {
  const [showText, setShowText] = useState(false);
  const toggleCls = "mt-2 h-auto px-0 text-muted-foreground hover:text-foreground";

  if (m.html && !showText) {
    return (
      <div>
        <EmailHtml html={m.html} />
        <Button type="button" variant="link" size="xs" onClick={() => setShowText(true)} className={toggleCls}>
          View plain text
        </Button>
      </div>
    );
  }
  const { main, quoted } = splitQuotedEmail(m.body);
  return (
    <div>
      <RichText html={main} className="max-w-none text-sm leading-relaxed" />
      {quoted ? <QuotedToggle html={quoted} /> : null}
      {m.html ? (
        <Button type="button" variant="link" size="xs" onClick={() => setShowText(false)} className={toggleCls}>
          View original email
        </Button>
      ) : null}
    </div>
  );
}

export function MessageItem({
  m,
  customerKey,
  callsHref,
  threadSubject,
}: {
  m: ThreadMessage;
  customerKey?: string | null;
  /** The full call log, when the Calls plugin is on. */
  callsHref?: string | null;
  /** The subject shown once at the top of the thread — repeated per email only
   *  when this message actually changed it (a renamed reply chain). */
  threadSubject?: string | null;
}) {
  const meta = chan(m.channel);
  const outbound = m.direction === "out";

  // Email = full-bleed reading block (no card gutter); call = transcript card; others = chat bubble.
  if (m.channel === "email") {
    // The address on OUR side (which mailbox handled it): our from on outbound,
    // our to on inbound. The customer is the opposite side.
    const ourAddr = outbound ? m.fromAddr : m.toAddr;
    const senderName = outbound ? m.userName ?? "You" : m.fromAddr || "Them";
    const contactHref = customerKey ? `/contacts/${encodeURIComponent(customerKey)}` : null;
    // On inbound the sender IS the customer → link the name to their contact.
    const senderNode =
      contactHref && !outbound ? (
        <Link href={contactHref} className="truncate font-medium text-foreground hover:underline">
          {senderName}
        </Link>
      ) : (
        <span className="truncate font-medium text-foreground">{senderName}</span>
      );
    return (
      <article className={cn("px-4 py-3 sm:px-5", outbound && "bg-primary/[0.03]")}>
        <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
          <meta.Icon className={cn("size-3.5 shrink-0", meta.accent)} />
          {senderNode}
          {/* Which of our mailboxes handled this email — personal (owner-scoped) or
              a shared team inbox. Always labelled so it's never ambiguous. */}
          {m.mailboxId != null ? (
            <span
              title={m.mailboxLabel ? `Personal mailbox · ${m.mailboxLabel}` : "Personal mailbox (only you can see it)"}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-violet-500/10 px-1.5 py-0.5 text-2xs font-medium text-violet-700 dark:text-violet-400"
            >
              <LockIcon className="size-3" /> Personal
              {m.mailboxLabel ? <span className="hidden max-w-[10rem] truncate sm:inline">· {m.mailboxLabel}</span> : null}
            </span>
          ) : (
            <span
              title={ourAddr ? `Shared team mailbox · ${ourAddr}` : "Shared team mailbox"}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground"
            >
              <UsersIcon className="size-3" /> Shared
              {ourAddr ? <span className="hidden max-w-[12rem] truncate sm:inline">· {ourAddr}</span> : null}
            </span>
          )}
          <span suppressHydrationWarning className="ml-auto flex shrink-0 items-center gap-1 tabular-nums">
            {formatRelative(m.createdAt)}
            {outbound ? <DeliveryStatus status={m.status} /> : null}
          </span>
        </div>
        {/* Envelope line: the exact address it came FROM and the address it was sent
            TO, so which account is which is never in doubt. The customer's address
            links to their contact. */}
        {m.fromAddr || m.toAddr ? (
          <div className="mb-2 flex items-center gap-1 pl-[1.375rem] text-xs text-muted-foreground/80">
            <span className="truncate">{m.fromAddr ?? "—"}</span>
            <ArrowRightIcon className="size-3 shrink-0" />
            {contactHref && outbound ? (
              <Link href={contactHref} className="truncate hover:text-foreground hover:underline">
                {m.toAddr ?? "—"}
              </Link>
            ) : (
              <span className="truncate">{m.toAddr ?? "—"}</span>
            )}
          </div>
        ) : null}
        {/* The thread header already carries the chain's subject, so repeating
            it on every email is noise. A message that CHANGED it is news. */}
        {m.subject && m.subject !== threadSubject ? (
          <div className="mb-1.5 pl-[1.375rem] text-sm font-semibold text-foreground">{m.subject}</div>
        ) : null}
        <EmailBody m={m} />
      </article>
    );
  }
  if (m.channel === "call") {
    // A call is an EVENT in the timeline, not a message in it — so it reads as a
    // centred system chip between the bubbles rather than a card that competes
    // with them. Duration and summary come from the `calls` row this message
    // mirrors; a manually logged call has neither (logManualCall writes only the
    // message), so the chip falls back to the body it does have.
    const duration = callDuration(m.callDurationSec);
    const summary = (m.callSummary ?? "").trim() || htmlToText(m.body) || (outbound ? "Phone call" : "Inbound call");
    const chip = (
      <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border bg-muted/60 px-3 py-1 text-xs text-muted-foreground">
        <span suppressHydrationWarning className="shrink-0">{dayLabel(m.createdAt)}</span>
        <span className="shrink-0">· logged call</span>
        {duration ? <span className="shrink-0 tabular-nums">· {duration}</span> : null}
        <span className="min-w-0 truncate">— {summary}</span>
      </span>
    );
    return (
      <div className="flex justify-center px-3 py-2">
        {/* The recording and transcript live in the call log, which only exists
            while the Calls plugin is on. */}
        {callsHref ? (
          <Link href={callsHref} className="min-w-0 transition-opacity hover:opacity-80" title="Open the full call log">
            {chip}
          </Link>
        ) : (
          chip
        )}
      </div>
    );
  }
  // Bubble channels only (sms / whatsapp / telegram / chat). Email keeps its own
  // reading block above — flattening it into a bubble would throw away the
  // sandboxed HTML preview, the quoted-chain collapse and the mailbox badge.
  const sender = outbound ? (m.userName ?? "You") : (m.fromAddr || "Them");
  return (
    <div className={cn("flex px-3 py-1.5", outbound ? "justify-end" : "justify-start")}>
      <div className="max-w-[75%]">
        {/* Who, on what channel, when — above the bubble rather than under it.
            In a thread that merges SMS, WhatsApp and chat, "which channel was
            this?" is a question about every single line. */}
        <div
          suppressHydrationWarning
          className={cn(
            "mb-1 flex items-center gap-1 px-1 text-2xs text-muted-foreground",
            outbound ? "justify-end" : "justify-start",
          )}
        >
          <span className="truncate font-medium text-foreground/70">{sender}</span>
          <span>· {meta.label} ·</span>
          <span className="shrink-0">{formatRelative(m.createdAt)}</span>
          {outbound ? <DeliveryStatus status={m.status} /> : null}
        </div>
        <div
          className={cn(
            "px-3 py-2 text-sm",
            outbound
              ? "rounded-[10px_10px_3px_10px] border border-primary/25 bg-primary/10 text-foreground"
              : "rounded-[10px_10px_10px_3px] border bg-muted",
          )}
        >
          <p className="whitespace-pre-wrap break-words">{htmlToText(m.body)}</p>
        </div>
      </div>
    </div>
  );
}
