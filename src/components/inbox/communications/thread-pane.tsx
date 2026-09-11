"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RiArrowLeftLine, RiUser3Line, RiCheckLine, RiArrowDownSLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/briefing/chips";
import { initials, dayKey, dayLabel } from "@/lib/format";
import { channelMeta as chan, OUTBOUND_CHANNELS } from "@/lib/channels";
import { channelReachability, firstSendable } from "@/lib/messaging/reachability";
import { looksEmail, looksPhone } from "@/lib/validate";
import { cn } from "@/lib/utils";
import type { ThreadMessage, ConversationContext } from "@/lib/messaging/inbox";
import type { Selection } from "./types";
import { MessageItem } from "./message-item";
import { ThreadComposer } from "./thread-composer";

/** Plain custom assign dropdown (base-ui Menu is banned here). Lazily fetches
 * the active teammate list on first open. */
function AssignMenu({
  assigneeId,
  assigneeName,
  me,
  onAssign,
}: {
  assigneeId: number | null;
  assigneeName: string | null;
  me: { id: number; name: string };
  onAssign: (id: number | null, name: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [users, setUsers] = useState<{ id: number; name: string | null; email: string }[] | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    if (users === null) {
      fetch("/api/users/mentionable", { cache: "no-store" })
        .then((r) => r.json())
        .then((d: { users?: { id: number; name: string | null; email: string }[] }) => setUsers(d.users ?? []))
        .catch(() => setUsers([]));
    }
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, users]);

  return (
    <div ref={rootRef} className="relative">
      <Button variant="outline" size="xs" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        {assigneeName ? (
          <span className="flex size-4 items-center justify-center rounded-full bg-primary/10 text-[9px] font-semibold text-primary">
            {initials(assigneeName)}
          </span>
        ) : null}
        {assigneeName ? `Assigned: ${assigneeName}` : "Assign"}
        <RiArrowDownSLine className="size-3.5" />
      </Button>
      {open ? (
        <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-48 overflow-hidden rounded-md border bg-popover py-1 shadow-md">
          {assigneeId !== me.id ? (
            <MenuItem
              label="Assign to me"
              strong
              onClick={() => {
                onAssign(me.id, me.name);
                setOpen(false);
              }}
            />
          ) : null}
          {assigneeId != null ? (
            <MenuItem
              label="Unassign"
              onClick={() => {
                onAssign(null, null);
                setOpen(false);
              }}
            />
          ) : null}
          <div className="my-1 h-px bg-border" />
          {users === null ? (
            <div className="px-3 py-1.5 text-xs text-muted-foreground">Loading…</div>
          ) : (
            users
              .filter((u) => u.id !== assigneeId)
              .map((u) => (
                <MenuItem
                  key={u.id}
                  label={u.name || u.email}
                  onClick={() => {
                    onAssign(u.id, u.name || u.email);
                    setOpen(false);
                  }}
                />
              ))
          )}
        </div>
      ) : null}
    </div>
  );
}

function MenuItem({ label, strong, onClick }: { label: string; strong?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        "block w-full truncate px-3 py-1.5 text-left text-xs transition-colors hover:bg-muted",
        strong && "font-medium",
      )}
    >
      {label}
    </button>
  );
}

export function ThreadPane({
  selection,
  thread,
  context,
  loading,
  me,
  callsHref,
  channelReady,
  railOpen,
  draftSignal,
  onBack,
  onSent,
  onDone,
  onAssign,
}: {
  selection: Selection;
  thread: ThreadMessage[];
  context: ConversationContext | null;
  loading: boolean;
  me: { id: number; name: string };
  /** The full call log, when the Calls plugin is on — null hides the link out
   *  of a call chip rather than routing to a disabled plugin page. */
  callsHref: string | null;
  /** Which providers are connected, keyed by channel — a credential read the
   *  page resolved on the server. */
  channelReady: Record<string, boolean>;
  /** Whether the copilot rail (which carries "Open 360 →") is showing. */
  railOpen: boolean;
  draftSignal?: { text: string; channel: string; nonce: number } | null;
  onBack: () => void;
  onSent: () => Promise<void>;
  onDone: (done: boolean) => void | Promise<void>;
  onAssign: (id: number | null, name: string | null) => void | Promise<void>;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Jump to the latest message whenever the thread changes.
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread]);

  const name =
    selection.mode === "conversation" ? selection.conv.name : selection.name || selection.address;
  const customerKey =
    selection.mode === "conversation" ? selection.conv.customerKey : selection.customerKey;
  const headerChannel =
    selection.mode === "conversation" ? selection.conv.channel : selection.channel;

  // The ad-hoc address this conversation is anchored to, when there is no
  // contact behind it: a typed recipient, or the grouped sender of an
  // unknown-sender thread (WhatsApp senders arrive prefixed).
  const adHoc =
    selection.mode === "new"
      ? selection.address
      : selection.conv.kind === "unknown"
        ? (selection.conv.sender?.replace(/^whatsapp:/, "") ?? "")
        : "";
  // One pass over the timeline for the addresses it proves. Oldest-first, so the
  // last write wins.
  const lastFrom: Record<string, string> = {};
  let telegramChatId: string | null = null;
  for (const m of thread) {
    if (m.direction === "in" && m.fromAddr) lastFrom[m.channel] = m.fromAddr;
    // Telegram is addressed by a CHAT ID, not a phone number, and it lives in
    // to_addr in both directions ("telegram" is the broadcast sentinel the send
    // route writes when there was no chat to reply into — not an address).
    if (m.channel === "telegram" && m.toAddr && m.toAddr !== "telegram") telegramChatId = m.toAddr;
  }
  // A customer_key IS the email address for email-sourced contacts, and the send
  // route falls back to it — so a contact with no metrics row yet is still
  // emailable and must not be told otherwise.
  const emailAddr =
    context?.email ??
    (looksEmail(adHoc) ? adHoc : null) ??
    (customerKey?.includes("@") ? customerKey : null) ??
    lastFrom.email ??
    null;
  const phoneAddr =
    context?.phone ?? (looksPhone(adHoc) ? adHoc : null) ?? lastFrom.sms ?? lastFrom.whatsapp ?? null;
  // Which channels can carry a reply, and — the part that used to be missing —
  // why the others can't. Consent is deliberately NOT preflighted here: this
  // pane re-renders on every thread switch, and `POST /api/inbox/send` re-checks
  // it at send time either way.
  const channelState = channelReachability({
    channels: OUTBOUND_CHANNELS,
    providers: channelReady,
    addresses: { email: emailAddr, phone: phoneAddr, telegramChatId },
  });
  // Default to the last inbound channel that is actually SENDABLE (reply on the
  // channel they used), else the first one that works. A live-chat thread must
  // not default to "chat" — a channel the send API rejects (400), making replies
  // fail unless the user manually picks Email.
  const defaultChannel =
    [...thread].reverse().find((m) => m.direction === "in" && channelState[m.channel]?.ok)?.channel ??
    firstSendable(channelState, OUTBOUND_CHANNELS) ??
    "email";
  // A new copilot draft (nonce) remounts the composer so it re-initialises with
  // that draft as its starting body/channel — cleaner than a syncing effect.
  const composerKey = `${customerKey ?? (selection.mode === "new" ? selection.address : "x")}:${defaultChannel}:${draftSignal?.nonce ?? 0}`;
  const headerMeta = chan(headerChannel);
  // The thread's title = the most recent email subject (emails share a subject
  // across a reply chain). Shown once at the top instead of on every message.
  const threadSubject = [...thread].reverse().find((m) => m.channel === "email" && m.subject)?.subject ?? null;

  // A clinic emails from one buyer's address but IS the account, so the header
  // names the account and the subtitle names the address that wrote in.
  const title = context?.company || context?.name || name;
  // "All channels, one thread" is literally true of a customer thread — the
  // query selects every non-chat channel for the customer key. It is NOT true of
  // a chat session or an unmatched sender, so those say what they actually are.
  const unified = selection.mode === "new" ? selection.customerKey != null : selection.conv.kind === "customer";
  const senderId = selection.mode === "new" ? selection.address : (selection.conv.sender ?? headerMeta.label);
  const channelClause = unified ? " · all channels, one thread" : ` · ${headerMeta.label}`;
  // A customer key with no metrics row is a contact we simply haven't recomputed
  // yet — still linked, so it must not be labelled as an unmatched sender.
  const subtitle = context
    ? `${context.email ?? senderId}${channelClause}`
    : customerKey
      ? `${customerKey}${channelClause}`
      : `${senderId} · not linked to a contact`;
  // customer_metrics carries the VIP verdict two ways — the health status the CRM
  // shows and the ordering band analytics derives. Either is enough to say it.
  const vip = context?.healthStatus === "VIP" || context?.frequencyBand === "frequent_vip";
  const reorderPill =
    context?.reorderStatus === "overdue"
      ? "Reorder overdue"
      : context?.reorderStatus === "due_soon"
        ? "Reorder due soon"
        : null;

  return (
    <>
      <div className="flex items-center gap-2.5 border-b bg-card px-4 py-2.5">
        <button type="button" onClick={onBack} className="rounded-md p-1 hover:bg-muted md:hidden" aria-label="Back">
          <RiArrowLeftLine className="size-4" />
        </button>
        {/* No channel dot on the avatar any more — every message line in the
            timeline now names its own channel, and a single badge here was only
            ever true of the LATEST message. */}
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-muted text-[11px] font-black text-muted-foreground">
          {initials(title)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-black">{title}</span>
            {vip ? (
              <Chip
                className="shrink-0 border-foreground bg-foreground px-1.5 py-0 text-[10.5px] text-background"
                why="Top-band account by order frequency and spend"
              >
                VIP
              </Chip>
            ) : null}
            {reorderPill ? (
              <Chip
                tone="warn"
                className="shrink-0 px-1.5 py-0 text-[10.5px]"
                why="From their own reorder cadence, not a calendar rule"
              >
                {reorderPill}
              </Chip>
            ) : null}
          </div>
          <div className="truncate text-xs text-muted-foreground">{subtitle}</div>
        </div>
        {selection.mode === "conversation" ? (
          <>
            <AssignMenu
              assigneeId={selection.conv.assigneeId}
              assigneeName={selection.conv.assigneeName}
              me={me}
              onAssign={onAssign}
            />
            <Button
              variant="outline"
              size="xs"
              onClick={() => onDone(selection.conv.convStatus === "open")}
              title={selection.conv.convStatus === "done" ? "Reopen this conversation" : "Mark this conversation done"}
              className={cn(selection.conv.convStatus === "done" ? undefined : "text-delta-up")}
            >
              <RiCheckLine className="size-3.5" />
              {selection.conv.convStatus === "done" ? "Reopen" : "Mark done"}
            </Button>
          </>
        ) : null}
        {/* The copilot rail's "Open 360 →" is what replaced this button. Below
            xl the rail doesn't render at all, and it can be collapsed above it —
            in either case the contact would otherwise be unreachable from here. */}
        {customerKey ? (
          <Button
            variant="outline"
            size="xs"
            className={cn(railOpen && "xl:hidden")}
            render={<Link href={`/contacts/${encodeURIComponent(customerKey)}`} />}
          >
            <RiUser3Line className="size-3.5" /> Profile
          </Button>
        ) : null}
      </div>

      {threadSubject ? (
        <div className="flex items-center gap-2 border-b bg-card px-4 py-1.5">
          <span className="truncate text-sm font-semibold" title={threadSubject}>{threadSubject}</span>
        </div>
      ) : null}

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto bg-background" role="feed" aria-busy={loading}>
        {loading ? (
          <div className="space-y-3 p-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className={cn("flex", i % 2 ? "justify-end" : "justify-start")}>
                <div className="h-12 w-2/3 animate-pulse rounded-2xl bg-muted" />
              </div>
            ))}
          </div>
        ) : thread.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {selection.mode === "new"
              ? "New conversation — write the first message below."
              : "No messages in this conversation yet."}
          </p>
        ) : (
          <div className="divide-y divide-border/60">
            {thread.map((m, i) => {
              const prev = thread[i - 1];
              const showDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
              const showChannelDivider = prev && prev.channel !== m.channel;
              return (
                <div key={m.id}>
                  {showDay ? (
                    <div className="flex items-center justify-center py-2.5">
                      <span className="rounded-full border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{dayLabel(m.createdAt)}</span>
                    </div>
                  ) : null}
                  {showChannelDivider && !showDay ? (
                    <div className="flex items-center justify-center py-1.5">
                      <span className="text-[11px] text-muted-foreground">— switched to {chan(m.channel).label} —</span>
                    </div>
                  ) : null}
                  <MessageItem m={m} customerKey={customerKey} callsHref={callsHref} threadSubject={threadSubject} />
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ThreadComposer
        key={composerKey}
        customerKey={customerKey}
        toAddress={
          selection.mode === "new"
            ? selection.address
            : // Unknown-sender threads have no customerKey — reply to the grouped
              // sender address (the send API accepts an ad-hoc `to`).
              selection.conv.kind === "unknown"
              ? (selection.conv.sender?.replace(/^whatsapp:/, "") ?? null)
              : null
        }
        channelState={channelState}
        defaultChannel={defaultChannel}
        sourceChannel={headerChannel}
        initialBody={draftSignal?.text}
        initialChannel={draftSignal?.channel}
        onSent={onSent}
      />
    </>
  );
}
