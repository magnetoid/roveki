"use client";

/**
 * The Communications hub — a 3-pane omnichannel surface (conversation list,
 * message thread, customer context rail) with team-inbox triage: Mine /
 * Unassigned / All views, Open / Done status, unread tracking and assignment.
 * This orchestrator owns the list + selection + thread state; the panes live in
 * sibling modules: conversation-list, thread-pane (→ message-item,
 * thread-composer), context-rail, new-conversation-dialog.
 */
import { useCallback, useState } from "react";
import Link from "next/link";
import { useLatestRequest } from "@/hooks/use-latest-request";
import { ExternalLinkIcon, MessageCircleIcon, SparklesIcon, UserPlusIcon } from "lucide-react";
import { StatusDot } from "@/components/briefing/chips";
import type { Tone } from "@/components/briefing/tone";
import { Button } from "@/components/ui/button";
import { channelMeta as chan } from "@/lib/channels";
import { cn } from "@/lib/utils";
import type { ThreadMessage, ConversationContext } from "@/lib/messaging/inbox";
import type { MailHealth } from "@/lib/messaging/inbox-copy";
import type { TriagedConversation } from "@/lib/messaging/inbox-state";
import { conversationRef } from "@/lib/messaging/inbox-ref";
import type { Selection } from "./types";
import { ConversationListRow } from "./conversation-list";
import { ThreadPane } from "./thread-pane";
import { CopilotPane } from "./copilot-pane";
import { NewConversationDialog } from "./new-conversation-dialog";

/** Poller freshness in the shared tone vocabulary, exactly as DataHealth maps it. */
const MAIL_TONE: Record<MailHealth["state"], Tone> = { ok: "ok", warn: "warn", stale: "risk" };

type View = "mine" | "unassigned" | "all";
type StatusTab = "open" | "done";

/** A channel filter rendered as an underline tab in the top bar. */
function ChannelTab({
  label,
  count,
  active,
  why,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  /** What this count counts. The channel chips count MESSAGES while the view
   *  tabs count CONVERSATIONS, so the two rows never add up to each other —
   *  unlabelled, that looks like a bug rather than two different questions. */
  why?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={why}
      className={cn(
        "flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
      {count > 0 ? <span className="rounded-full bg-muted px-1 text-2xs tabular-nums">{count}</span> : null}
    </button>
  );
}

export function Communications({
  initialConversations,
  channelCounts,
  callsHref,
  callsCount,
  me,
  aiConfigured,
  channelReady,
  currency,
  canSeeDrafts,
  mailHealth,
}: {
  initialConversations: TriagedConversation[];
  channelCounts: { channel: string; n: number }[];
  callsHref: string | null;
  callsCount: number;
  me: { id: number; name: string };
  aiConfigured: boolean;
  /** Which providers are connected, keyed by channel. Server-only credential
   *  reads, resolved on /inbox and handed down to both composers so an
   *  unusable channel can say why instead of failing at the provider. */
  channelReady: Record<string, boolean>;
  /** The store's own currency. The rail hardcoded GBP before this, which was
   *  simply wrong for a store selling in anything else. */
  currency: string;
  /** ROLE_SETS.commerceSalesUp — whether the draft-order row may be offered. */
  canSeeDrafts: boolean;
  /** Poller freshness, already decided on the server: this component may not
   *  read the clock (react-hooks/purity) and its output must not drift across
   *  hydration. Null when the workspace has no email accounts at all. */
  mailHealth: MailHealth | null;
}) {
  const [list, setList] = useState<TriagedConversation[]>(initialConversations);
  const [filterChannel, setFilterChannel] = useState<string | null>(null);
  const [view, setView] = useState<View>("all");
  const [statusTab, setStatusTab] = useState<StatusTab>("open");
  const [mailboxFilter, setMailboxFilter] = useState<"all" | "shared" | "personal">("all");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [thread, setThread] = useState<ThreadMessage[]>([]);
  const [context, setContext] = useState<ConversationContext | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [mobileThread, setMobileThread] = useState(false); // small screens: show thread over list
  const [copilotCollapsed, setCopilotCollapsed] = useState(false); // wide screens: hide the right rail
  // A copilot draft pushed into the composer — nonce bumps so the same text can
  // be re-applied and the composer's effect fires each time.
  const [draftSignal, setDraftSignal] = useState<{ text: string; channel: string; nonce: number } | null>(null);
  const { next: nextThreadReq, isStale: threadReqStale } = useLatestRequest();

  const total = channelCounts.filter((c) => c.channel !== "call").reduce((s, c) => s + c.n, 0);
  // inboxChannelCounts sorts count-desc, but the Calls chip's number comes from
  // countCalls() over a different table — dropped into that ordering it would
  // imply a comparison with the message counts that isn't one. Pinned last.
  const channelChips = [
    ...channelCounts.filter((c) => c.channel !== "call"),
    ...channelCounts.filter((c) => c.channel === "call"),
  ];

  const refreshList = useCallback(async (channel: string | null) => {
    try {
      const qs = channel ? `?channel=${encodeURIComponent(channel)}` : "";
      const res = await fetch(`/api/conversations${qs}`, { cache: "no-store" });
      const d = (await res.json().catch(() => ({}))) as { conversations?: TriagedConversation[] };
      if (d.conversations) setList(d.conversations);
    } catch {
      /* keep previous list */
    }
  }, []);

  function pickFilter(channel: string | null) {
    setFilterChannel(channel);
    void refreshList(channel);
  }

  const loadThread = useCallback(async (sel: Selection) => {
    // Claim a token so a slow response for a previously-selected conversation
    // can't overwrite the thread/context of a newer selection (fetch race).
    const token = nextThreadReq();
    if (sel.mode === "new") {
      // A brand-new ad-hoc conversation: no history yet. Load context if the
      // recipient is a known customer.
      setThread([]);
      setContext(null);
      if (sel.customerKey) {
        try {
          const res = await fetch(
            `/api/conversations/thread?kind=customer&key=${encodeURIComponent(sel.customerKey)}`,
            { cache: "no-store" },
          );
          const d = (await res.json().catch(() => ({}))) as { messages?: ThreadMessage[]; context?: ConversationContext | null };
          if (threadReqStale(token)) return;
          setThread(d.messages ?? []);
          setContext(d.context ?? null);
        } catch {
          /* empty */
        }
      }
      return;
    }
    const c = sel.conv;
    setThreadLoading(true);
    setThread([]);
    setContext(null);
    try {
      const qs = new URLSearchParams({ kind: c.kind });
      if (c.customerKey) qs.set("key", c.customerKey);
      if (c.kind === "unknown") {
        qs.set("channel", c.channel);
        qs.set("sender", c.sender ?? "");
      }
      if (c.sessionId != null) qs.set("sessionId", String(c.sessionId));
      const res = await fetch(`/api/conversations/thread?${qs.toString()}`, { cache: "no-store" });
      const d = (await res.json().catch(() => ({}))) as { messages?: ThreadMessage[]; context?: ConversationContext | null };
      if (threadReqStale(token)) return; // a newer conversation was selected mid-flight
      setThread(d.messages ?? []);
      setContext(d.context ?? null);
    } catch {
      /* empty */
    } finally {
      // Only the latest request owns the loading flag — a superseded one must not
      // clear the spinner the newer request just turned on.
      if (!threadReqStale(token)) setThreadLoading(false);
    }
  }, [nextThreadReq, threadReqStale]);

  function selectConversation(conv: TriagedConversation) {
    setSelection({ mode: "conversation", conv });
    setDraftSignal(null); // a copilot draft never carries into another thread
    setMobileThread(true);
    void loadThread({ mode: "conversation", conv });
    // Opening a thread marks it read — optimistically locally, fire-and-forget
    // to the server watermark.
    if (conv.unread) {
      setList((l) => l.map((c) => (c.key === conv.key ? { ...c, unread: false } : c)));
      const ref = conversationRef(conv);
      void fetch("/api/conversations/read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(ref),
      }).catch(() => {});
    }
  }
  function selectNew(sel: Extract<Selection, { mode: "new" }>) {
    setSelection(sel);
    setDraftSignal(null);
    setNewOpen(false);
    setMobileThread(true);
    void loadThread(sel);
  }

  /** Done / reopen / assign — optimistic local update + server write. */
  const applyState = useCallback(
    async (conv: TriagedConversation, patch: Partial<TriagedConversation>, body: Record<string, unknown>) => {
      setList((l) => l.map((c) => (c.key === conv.key ? { ...c, ...patch } : c)));
      setSelection((sel) =>
        sel?.mode === "conversation" && sel.conv.key === conv.key ? { ...sel, conv: { ...sel.conv, ...patch } } : sel,
      );
      try {
        await fetch("/api/conversations/state", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...conversationRef(conv), ...body }),
        });
      } catch {
        void refreshList(filterChannel); // roll back to server truth
      }
    },
    [filterChannel, refreshList],
  );

  const markDone = useCallback(
    (conv: TriagedConversation, done: boolean) =>
      applyState(conv, { convStatus: done ? "done" : "open" }, { action: done ? "done" : "reopen" }),
    [applyState],
  );
  const assign = useCallback(
    (conv: TriagedConversation, assigneeId: number | null, assigneeName: string | null) =>
      applyState(conv, { assigneeId, assigneeName }, { action: "assign", assigneeId }),
    [applyState],
  );

  // Client-side view/status filtering — the list is bounded (≤200), so tab
  // switches are instant and the tab counts stay consistent with what's shown.
  const byStatus = list.filter((c) => c.convStatus === statusTab);
  const mineCount = byStatus.filter((c) => c.assigneeId === me.id).length;
  const unassignedCount = byStatus.filter((c) => c.assigneeId == null).length;
  // Mailbox filter (email): personal = a private/owner-scoped mailbox, shared = the team inbox.
  const personalCount = byStatus.filter((c) => c.private === true).length;
  const sharedCount = byStatus.filter((c) => c.channel === "email" && !c.private).length;
  const matchesMailbox = (c: TriagedConversation) =>
    mailboxFilter === "all"
      ? true
      : mailboxFilter === "personal"
        ? c.private === true
        : c.channel === "email" && !c.private;
  const filtered = byStatus.filter(
    (c) =>
      (view === "mine" ? c.assigneeId === me.id : view === "unassigned" ? c.assigneeId == null : true) &&
      matchesMailbox(c),
  );
  const unreadCount = byStatus.filter((c) => c.unread).length;

  const selectedKey = selection?.mode === "conversation" ? selection.conv.key : selection?.mode === "new" ? `new:${selection.address}` : null;

  async function afterSend() {
    if (selection) await loadThread(selection);
    await refreshList(filterChannel);
  }

  // `danger` is the All tab only: its number is UNREAD, not total, and reading it
  // as "all 5 conversations" is the single most misleading thing on this bar.
  const viewTab = (v: View, label: string, count: number, why: string, danger = false) => (
    <button
      type="button"
      onClick={() => setView(v)}
      title={why}
      className={cn(
        "rounded-md px-2 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        view === v ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
      {count > 0 ? (
        <span className={cn("ml-1 tabular-nums", danger ? "font-medium text-delta-down" : "opacity-70")}>{count}</span>
      ) : null}
    </button>
  );

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] min-h-[32rem] flex-col overflow-hidden border-b bg-card">
      {/* Toolbar just below the top bar: team-inbox views + new on the left,
          channel filter tabs on the right. */}
      <div className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-2 py-1.5">
        <div className="inline-flex rounded-lg border bg-background/60 p-0.5" title="Conversations in this view">
          {viewTab("mine", "Mine", mineCount, "Conversations assigned to you")}
          {viewTab("unassigned", "Unassigned", unassignedCount, "Conversations nobody has picked up")}
          {viewTab("all", "All", unreadCount, "Unread in this view", true)}
        </div>
        <Button size="sm" variant="outline" onClick={() => setNewOpen(true)} title="New conversation">
          <UserPlusIcon className="size-4" /> New
        </Button>
        <div className="ml-auto flex items-center gap-0.5 overflow-x-auto">
          <ChannelTab
            label="All"
            count={total}
            active={!filterChannel}
            why="Messages across every channel"
            onClick={() => pickFilter(null)}
          />
          {channelChips.map((c) => (
            <ChannelTab
              key={c.channel}
              label={c.channel === "call" ? "Calls" : chan(c.channel).label}
              count={c.channel === "call" ? callsCount : c.n}
              active={filterChannel === c.channel}
              why={
                c.channel === "call"
                  ? "Logged and recorded calls"
                  : `${chan(c.channel).label} messages`
              }
              onClick={() => pickFilter(c.channel)}
            />
          ))}
          {/* Mailbox filter: shared team inbox vs personal mailboxes (email). */}
          <span className="mx-1 h-5 w-px shrink-0 bg-border" />
          <ChannelTab
            label="Shared"
            count={sharedCount}
            active={mailboxFilter === "shared"}
            why="Email through the shared team inbox"
            onClick={() => setMailboxFilter((m) => (m === "shared" ? "all" : "shared"))}
          />
          <ChannelTab
            label="Personal"
            count={personalCount}
            active={mailboxFilter === "personal"}
            why="Email through a mailbox only you can see"
            onClick={() => setMailboxFilter((m) => (m === "personal" ? "all" : "personal"))}
          />
        </div>
      </div>

      {/* The three panes */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* Pane 1 — conversation list */}
      <aside
        className={cn(
          "flex w-full shrink-0 flex-col border-r md:w-[20rem] lg:w-[22rem]",
          mobileThread ? "hidden md:flex" : "flex",
        )}
      >
        {/* Open / Done status — views + channel filters live in the top bar now. */}
        <div className="flex items-center border-b p-2">
          <span className="inline-flex rounded-md border bg-muted/40 p-0.5">
            {(["open", "done"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusTab(s)}
                className={cn(
                  "rounded px-2 py-0.5 text-xs font-medium capitalize transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  statusTab === s ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {s}
              </button>
            ))}
          </span>
        </div>

        {/* Full call log link when browsing calls (recordings + transcripts). */}
        {filterChannel === "call" && callsHref ? (
          <Link
            href={callsHref}
            className="flex items-center gap-1.5 border-b bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ExternalLinkIcon className="size-3.5" /> Open the full call log (recordings &amp; transcripts)
          </Link>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-3 py-10 text-center text-sm text-muted-foreground">
              {/* Distinguish the empty causes so an active filter doesn't read
                  as "you have no conversations". */}
              <span>
                {statusTab === "done"
                  ? "Nothing marked done yet."
                  : view === "mine"
                    ? "Nothing assigned to you."
                    : view === "unassigned"
                      ? "No unassigned conversations."
                      : filterChannel
                        ? `No ${(filterChannel === "call" ? "call" : chan(filterChannel).label.toLowerCase())} conversations.`
                        : "No conversations yet."}
              </span>
              {filterChannel ? (
                <Button type="button" variant="link" size="xs" onClick={() => pickFilter(null)}>
                  Show all channels
                </Button>
              ) : view !== "all" ? (
                <Button type="button" variant="link" size="xs" onClick={() => setView("all")}>
                  Show all conversations
                </Button>
              ) : (
                <Button type="button" variant="link" size="xs" onClick={() => setNewOpen(true)}>
                  Start a conversation
                </Button>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-border/60">
              {filtered.map((c) => (
                <ConversationListRow
                  key={c.key}
                  c={c}
                  active={selectedKey === c.key}
                  onClick={() => selectConversation(c)}
                  onDone={() => markDone(c, c.convStatus === "open")}
                />
              ))}
            </ul>
          )}
        </div>

        {/* What this pane actually does to a conversation when you touch it, and
            whether the mail behind it is still arriving. Both are invisible
            otherwise: a stalled poller looks exactly like a quiet morning, and
            the two count groups above measure different things. */}
        <div className="mt-auto shrink-0 border-t px-3 py-2 text-xs leading-[1.5] text-muted-foreground">
          <p>Opening a thread marks it read; Done archives it out of Open.</p>
          <p className="mt-0.5">
            Mine / Unassigned / All count conversations; the channel chips count messages.
          </p>
          {mailHealth ? (
            <p className="mt-1 flex items-center gap-1.5">
              <StatusDot tone={MAIL_TONE[mailHealth.state]} />
              {mailHealth.line}
            </p>
          ) : null}
          {mailHealth?.error ? (
            <p className="mt-0.5 font-medium text-amber-600 dark:text-amber-400">{mailHealth.error}</p>
          ) : null}
        </div>
      </aside>

      {/* Pane 2 — thread */}
      <section className={cn("flex min-w-0 flex-1 flex-col", mobileThread ? "flex" : "hidden md:flex")}>
        {selection ? (
          <ThreadPane
            selection={selection}
            thread={thread}
            context={context}
            loading={threadLoading}
            me={me}
            callsHref={callsHref}
            channelReady={channelReady}
            // Whether the copilot rail is actually showing. The rail's
            // "Open 360 →" is what replaces the header's Profile button, so with
            // the rail collapsed (or below xl) the button has to come back or
            // the contact is unreachable from the thread.
            // The rail only renders in "conversation" mode (pane 3 below), so
            // !copilotCollapsed alone over-claimed it: in "new" mode at xl+ the
            // Profile button hid itself in favour of a rail that was not there,
            // leaving a staged contact with no link out of the thread at all.
            railOpen={selection?.mode === "conversation" && !copilotCollapsed}
            draftSignal={draftSignal}
            onBack={() => setMobileThread(false)}
            onSent={afterSend}
            onDone={(done) => (selection.mode === "conversation" ? markDone(selection.conv, done) : Promise.resolve())}
            onAssign={(id, name) => (selection.mode === "conversation" ? assign(selection.conv, id, name) : Promise.resolve())}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <MessageCircleIcon className="size-6" />
            </span>
            <div>
              <p className="font-medium">Select a conversation</p>
              <p className="text-sm text-muted-foreground">Pick one on the left, or start a new one.</p>
            </div>
            <Button size="sm" onClick={() => setNewOpen(true)}>
              <UserPlusIcon className="size-4" /> New conversation
            </Button>
          </div>
        )}
      </section>

      {/* Pane 3 — AI Copilot + CRM context (wide screens), collapsible */}
      {selection?.mode === "conversation" ? (
        copilotCollapsed ? (
          <aside className="hidden w-11 shrink-0 flex-col items-center gap-2 border-l bg-card py-2 xl:flex">
            <button
              type="button"
              onClick={() => setCopilotCollapsed(false)}
              title="Show the AI copilot"
              aria-label="Show the AI copilot"
              className="flex items-center justify-center rounded-md p-1 transition-colors hover:bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="flex size-7 items-center justify-center rounded-md bg-violet-500/10 text-violet-500">
                <SparklesIcon className="size-4" />
              </span>
            </button>
            <span className="mt-1 text-2xs font-medium tracking-wide text-muted-foreground [writing-mode:vertical-rl]">
              AI copilot
            </span>
          </aside>
        ) : (
          <aside className="hidden w-[20rem] shrink-0 flex-col overflow-y-auto border-l xl:flex">
            <CopilotPane
              // Keyed on the selected conversation so switching threads remounts the
              // pane and clears its AI insight/draft — otherwise conversation A's
              // summary and draft reply persist onto conversation B (and could be
              // injected into B's composer via "Use this draft").
              key={selectedKey ?? "copilot"}
              selection={selection}
              context={context}
              aiConfigured={aiConfigured}
              currency={currency}
              canSeeDrafts={canSeeDrafts}
              onUseDraft={(text, channel) => setDraftSignal({ text, channel, nonce: Date.now() })}
              onCollapse={() => setCopilotCollapsed(true)}
            />
          </aside>
        )
      ) : null}
      </div>

      {newOpen ? (
        <NewConversationDialog
          aiConfigured={aiConfigured}
          channelReady={channelReady}
          onClose={() => setNewOpen(false)}
          onSent={async (sel) => {
            selectNew(sel);
            await refreshList(filterChannel);
          }}
        />
      ) : null}
    </div>
  );
}
