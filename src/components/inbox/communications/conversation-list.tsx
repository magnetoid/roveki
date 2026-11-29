"use client";

import { CheckIcon, LockIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/briefing/chips";
import { listTimestamp, initials } from "@/lib/format";
import { channelMeta as chan } from "@/lib/channels";
import { htmlToText } from "@/lib/html";
import { cn } from "@/lib/utils";
import type { TriagedConversation } from "@/lib/messaging/inbox-state";

/** Every chip on the row is a badge inside a 12px line, so they all run one
 * notch tighter than the Briefing default. */
const ROW_CHIP = "px-1.5 py-0 text-2xs font-medium";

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
  const preview = htmlToText(c.body) || `${meta.label} conversation`;
  return (
    <li className="group/row relative">
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-muted/50 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          active && "bg-muted",
          done && "opacity-60",
        )}
      >
        <span className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
          {initials(c.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cn("flex min-w-0 items-center gap-1.5", c.unread ? "font-semibold" : "font-medium")}>
              <span className="truncate text-sm">{c.name}</span>
              {/* Owner-scoped mail is the one thing nothing else on this row can
                  tell you — it is the only visible trace of visibleMailboxSql. */}
              {c.private ? (
                <LockIcon
                  className="size-3 shrink-0 text-violet-500"
                  role="img"
                  aria-label="Contains private-mailbox email"
                >
                  <title>Contains email from your private mailbox</title>
                </LockIcon>
              ) : null}
            </span>
            {/* An absolute stamp, not "3 hours ago": a list is read as a column,
                and clock times align where durations don't. Computed against
                today, so the hydration diff is suppressed like every other. */}
            <span suppressHydrationWarning className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {listTimestamp(c.createdAt)}
            </span>
          </span>

          <span className={cn("mt-0.5 flex items-baseline gap-1.5 text-xs", c.unread ? "text-foreground/80" : "text-muted-foreground")}>
            <span className="min-w-0 flex-1 truncate">
              {c.direction === "out" ? <span className="text-muted-foreground/70">You: </span> : null}
              {preview}
            </span>
            {done ? <span className="shrink-0 text-muted-foreground/70">✓ marked done</span> : null}
          </span>

          <span className="mt-1 flex flex-wrap items-center gap-1">
            {/* The channel as a readable word rather than a coloured dot on the
                avatar — a dot has to be learned, "SMS" does not. */}
            <Chip className={ROW_CHIP} why={`Latest message arrived by ${meta.label}`}>
              {meta.label}
            </Chip>
            {c.needsReply && !done ? (
              <Chip tone="warn" className={ROW_CHIP} why="The last message is inbound — the ball is in our court">
                needs reply
              </Chip>
            ) : null}
            {c.kind === "unknown" ? (
              <Chip tone="warn" className={ROW_CHIP} why="This sender doesn't match a contact yet">
                Unknown sender
              </Chip>
            ) : null}
            {/* Keyed on assigneeId, NOT assigneeName: users.name is nullable, so a
                conversation assigned to a teammate created without one would
                otherwise render the dashed "Unassigned" chip — a positive claim
                that is false, and one the toolbar counts (which do key on
                assigneeId) contradict on the same screen. */}
            {c.assigneeId != null ? (
              <Chip
                tone="info"
                className={cn(ROW_CHIP, "border-primary/25 bg-primary/10 text-primary")}
                why={c.assigneeName ? `Assigned to ${c.assigneeName}` : "Assigned to a teammate who has not set a name"}
              >
                {c.assigneeName ?? "Assigned"}
              </Chip>
            ) : (
              <Chip className={cn(ROW_CHIP, "border-dashed")} why="Nobody has picked this up">
                Unassigned
              </Chip>
            )}
          </span>
        </span>
        {c.unread ? (
          <span className="mt-[11px] size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />
        ) : null}
      </button>
      {/* Hover quick-action: mark done / reopen without opening the thread. */}
      <Button
        type="button"
        variant="outline"
        size="icon-xs"
        onClick={(e) => {
          e.stopPropagation();
          onDone();
        }}
        title={done ? "Reopen" : "Mark done"}
        aria-label={done ? "Reopen conversation" : "Mark conversation done"}
        className={cn(
          "absolute bottom-2 right-2 hidden group-hover/row:inline-flex",
          done && "text-emerald-600 dark:text-emerald-400",
        )}
      >
        <CheckIcon className="size-3.5" />
      </Button>
    </li>
  );
}
