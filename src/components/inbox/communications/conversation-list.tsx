"use client";

import { RiCheckLine, RiLockLine } from "@/lib/icons/remix-shim";
import { formatRelative, initials } from "@/lib/format";
import { channelMeta as chan } from "@/lib/channels";
import { htmlToText } from "@/lib/html";
import { cn } from "@/lib/utils";
import type { TriagedConversation } from "@/lib/messaging/inbox-state";

export function ConversationListRow({
  c,
  active,
  onClick,
  onDone,
}: {
  c: TriagedConversation;
  active: boolean;
  onClick: () => void;
  onDone: () => void;
}) {
  const meta = chan(c.channel);
  const done = c.convStatus === "done";
  return (
    <li className="group/row relative">
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/50",
          active && "bg-muted",
          done && "opacity-60",
        )}
      >
        {/* The channel dot on the avatar is the only channel indicator the row
            needs — no separate channel pill. */}
        <span className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
          {initials(c.name)}
          <span className={cn("absolute -bottom-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full ring-2 ring-card", meta.dot)}>
            <meta.Icon className="size-2.5 text-white" />
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cn("flex min-w-0 items-center gap-1.5", c.unread ? "font-semibold" : "font-medium")}>
              {c.unread ? <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" /> : null}
              <span className="truncate text-sm">{c.name}</span>
              {c.private ? (
                <RiLockLine
                  className="size-3 shrink-0 text-violet-500"
                  aria-label="Contains private-mailbox email"
                  title="Contains email from your private mailbox"
                />
              ) : null}
            </span>
            {/* Relative time is computed from Date.now(), so server and client
                renders can differ by a second — suppress the hydration diff. */}
            <span suppressHydrationWarning className="shrink-0 text-[11px] text-muted-foreground">{formatRelative(c.createdAt)}</span>
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className={cn("min-w-0 flex-1 truncate", c.unread && "text-foreground/80")}>
              {c.direction === "out" ? <span className="text-muted-foreground/70">You: </span> : null}
              {htmlToText(c.body) || `${meta.label} conversation`}
            </span>
            {c.needsReply && !done ? (
              <span className="shrink-0 rounded-full bg-amber-500/10 px-1.5 py-px text-[10px] font-medium text-amber-700 dark:text-amber-400">
                needs reply
              </span>
            ) : null}
            {c.kind === "unknown" ? (
              <span className="shrink-0 text-[10px] font-medium text-amber-600 dark:text-amber-400">Unlinked</span>
            ) : null}
            {c.assigneeName ? (
              <span
                className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[9px] font-semibold text-primary"
                title={`Assigned to ${c.assigneeName}`}
              >
                {initials(c.assigneeName)}
              </span>
            ) : null}
          </span>
        </span>
      </button>
      {/* Hover quick-action: mark done / reopen without opening the thread. */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onDone();
        }}
        title={done ? "Reopen" : "Mark done"}
        aria-label={done ? "Reopen conversation" : "Mark conversation done"}
        className={cn(
          "absolute right-2 top-2 hidden size-6 items-center justify-center rounded-md border bg-card text-muted-foreground shadow-sm transition-colors hover:text-foreground group-hover/row:flex",
          done && "text-emerald-600 dark:text-emerald-400",
        )}
      >
        <RiCheckLine className="size-3.5" />
      </button>
    </li>
  );
}
