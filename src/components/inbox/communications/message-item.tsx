"use client";

import { useState } from "react";
import Link from "next/link";
import { RiCheckLine, RiTimeLine, RiErrorWarningLine, RiPhoneLine, RiLockLine, RiGroupLine, RiArrowRightLine } from "@/lib/icons/remix-shim";
import { RichText } from "@/components/ui/rich-text";
import { formatRelative } from "@/lib/format";
import { channelMeta as chan } from "@/lib/channels";
import { htmlToText, splitQuotedEmail } from "@/lib/html";
import { cn } from "@/lib/utils";
import type { ThreadMessage } from "@/lib/messaging/inbox";
import { EmailHtml } from "./email-html";

function DeliveryStatus({ status }: { status: string }) {
  if (status === "failed") return <RiErrorWarningLine className="size-3 text-rose-500" />;
  if (status === "queued") return <RiTimeLine className="size-3 text-muted-foreground" />;
  return <RiCheckLine className="size-3 text-muted-foreground" />;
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
        className="rounded border px-1.5 py-0.5 text-[11px] leading-none text-muted-foreground transition-colors hover:bg-muted"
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
  const toggleCls = "mt-2 text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline";

  if (m.html && !showText) {
    return (
      <div>
        <EmailHtml html={m.html} />
        <button type="button" onClick={() => setShowText(true)} className={toggleCls}>
          View plain text
        </button>
      </div>
    );
  }
  const { main, quoted } = splitQuotedEmail(m.body);
  return (
    <div>
      <RichText html={main} className="max-w-none text-sm leading-relaxed" />
      {quoted ? <QuotedToggle html={quoted} /> : null}
      {m.html ? (
        <button type="button" onClick={() => setShowText(false)} className={toggleCls}>
          View original email
        </button>
      ) : null}
    </div>
  );
}

export function MessageItem({ m, customerKey }: { m: ThreadMessage; customerKey?: string | null }) {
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
        <Link href={contactHref} className="truncate font-semibold text-foreground hover:underline">
          {senderName}
        </Link>
      ) : (
        <span className="truncate font-semibold text-foreground">{senderName}</span>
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
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-400"
            >
              <RiLockLine className="size-3" /> Personal
              {m.mailboxLabel ? <span className="hidden max-w-[10rem] truncate sm:inline">· {m.mailboxLabel}</span> : null}
            </span>
          ) : (
            <span
              title={ourAddr ? `Shared team mailbox · ${ourAddr}` : "Shared team mailbox"}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
            >
              <RiGroupLine className="size-3" /> Shared
              {ourAddr ? <span className="hidden max-w-[12rem] truncate sm:inline">· {ourAddr}</span> : null}
            </span>
          )}
          {/* Subject lives once at the top of the thread now, not on every email. */}
          <span suppressHydrationWarning className="ml-auto flex shrink-0 items-center gap-1 tabular-nums">
            {formatRelative(m.createdAt)}
            {outbound ? <DeliveryStatus status={m.status} /> : null}
          </span>
        </div>
        {/* Envelope line: the exact address it came FROM and the address it was sent
            TO, so which account is which is never in doubt. The customer's address
            links to their contact. */}
        {m.fromAddr || m.toAddr ? (
          <div className="mb-2 flex items-center gap-1 pl-[1.375rem] text-[11px] text-muted-foreground/80">
            <span className="truncate">{m.fromAddr ?? "—"}</span>
            <RiArrowRightLine className="size-3 shrink-0" />
            {contactHref && outbound ? (
              <Link href={contactHref} className="truncate hover:text-foreground hover:underline">
                {m.toAddr ?? "—"}
              </Link>
            ) : (
              <span className="truncate">{m.toAddr ?? "—"}</span>
            )}
          </div>
        ) : null}
        <EmailBody m={m} />
      </article>
    );
  }
  if (m.channel === "call") {
    // Just a compact link into the Calls view (recording + transcript live there),
    // not the full transcript dumped inline.
    return (
      <div className="px-3 py-2">
        <Link
          href="/inbox?channel=call"
          className="flex items-center gap-2 rounded-lg border border-violet-500/20 bg-violet-500/5 px-3 py-2 text-xs transition-colors hover:bg-violet-500/10"
        >
          <RiPhoneLine className="size-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
          <span className="truncate font-medium text-foreground">{htmlToText(m.body) || (outbound ? "Phone call" : "Inbound call")}</span>
          <span suppressHydrationWarning className="ml-auto shrink-0 text-muted-foreground">{formatRelative(m.createdAt)}</span>
          <span className="shrink-0 font-medium text-violet-600 dark:text-violet-400">View conversation →</span>
        </Link>
      </div>
    );
  }
  return (
    <div className={cn("flex px-3 py-1.5", outbound ? "justify-end" : "justify-start")}>
      <div className="max-w-[75%]">
        <div
          className={cn(
            "rounded-2xl px-3 py-2 text-sm",
            outbound
              ? "rounded-br-sm bg-primary text-primary-foreground"
              : "rounded-bl-sm border bg-card",
          )}
        >
          <p className="whitespace-pre-wrap break-words">{htmlToText(m.body)}</p>
        </div>
        {/* Channel is already conveyed by the header + "switched to X" dividers,
            so the bubble footer stays minimal: just time (+ delivery status). */}
        <div suppressHydrationWarning className={cn("mt-0.5 flex items-center gap-1 px-1 text-[10px] text-muted-foreground", outbound ? "justify-end" : "justify-start")}>
          {formatRelative(m.createdAt)}
          {outbound ? <DeliveryStatus status={m.status} /> : null}
        </div>
      </div>
    </div>
  );
}
