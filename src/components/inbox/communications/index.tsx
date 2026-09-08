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
import { RiChat1Line, RiUserAddLine, RiExternalLinkLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { KaishaAvatar } from "@/components/kaisha-avatar";
import { useBranding } from "@/components/branding-provider";
import { channelMeta as chan } from "@/lib/channels";
import { cn } from "@/lib/utils";
import type { ThreadMessage, ConversationContext } from "@/lib/messaging/inbox";
import type { TriagedConversation } from "@/lib/messaging/inbox-state";
import { conversationRef } from "@/lib/messaging/inbox-ref";
import type { Selection } from "./types";
import { ConversationListRow } from "./conversation-list";
import { ThreadPane } from "./thread-pane";
import { CopilotPane } from "./copilot-pane";
import { NewConversationDialog } from "./new-conversation-dialog";

type View = "mine" | "unassigned" | "all";
type StatusTab = "open" | "done";

/** A channel filter rendered as an underline tab in the top bar. */
function ChannelTab({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
        active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
      {count > 0 ? <span className="rounded-full bg-muted px-1 text-[10px] tabular-nums">{count}</span> : null}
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
}: {
  initialConversations: TriagedConversation[];
  channelCounts: { channel: string; n: number }[];
  callsHref: string | null;
  callsCount: number;
  me: { id: number; name: string };
  aiConfigured: boolean;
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
  const kaishaName = useBranding().aiName || "Kaisha";
  // A copilot draft pushed into the composer — nonce bumps so the same text can
  // be re-applied and the composer's effect fires each time.
  const [draftSignal, setDraftSignal] = useState<{ text: string; channel: string; nonce: number } | null>(null);
  const { next: nextThreadReq, isStale: threadReqStale } = useLatestRequest();

  const total = channelCounts.filter((c) => c.channel !== "call").reduce((s, c) => s + c.n, 0);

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

  const viewTab = (v: View, label: string, count?: number) => (
    <button
      type="button"
      onClick={() => setView(v)}
      className={cn(
        "rounded-md px-2 py-1 text-xs font-medium transition-colors",
        view === v ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
      {count != null && count > 0 ? <span className="ml-1 tabular-nums opacity-70">{count}</span> : null}
    </button>
  );

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] min-h-[32rem] flex-col overflow-hidden border-b bg-card">
      {/* Toolbar just below the top bar: team-inbox views + new on the left,
          channel filter tabs on the right. */}
      <div className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-2 py-1.5">
        <div className="inline-flex rounded-lg border bg-background/60 p-0.5">
          {viewTab("mine", "Mine", mineCount)}
          {viewTab("unassigned", "Unassigned", unassignedCount)}
          {viewTab("all", "All", unreadCount)}
        </div>
        <Button size="sm" variant="outline" onClick={() => setNewOpen(true)} title="New conversation">
          <RiUserAddLine className="size-4" />
        </Button>
        <div className="ml-auto flex items-center gap-0.5 overflow-x-auto">
          <ChannelTab label="All" count={total} active={!filterChannel} onClick={() => pickFilter(null)} />
          {channelCounts.map((c) => (
            <ChannelTab
              key={c.channel}
              label={c.channel === "call" ? "Calls" : chan(c.channel).label}
              count={c.channel === "call" ? callsCount : c.n}
              active={filterChannel === c.channel}
              onClick={() => pickFilter(c.channel)}
            />
          ))}
          {/* Mailbox filter: shared team inbox vs personal mailboxes (email). */}
          <span className="mx-1 h-5 w-px shrink-0 bg-border" />
          <ChannelTab
            label="Shared"
            count={sharedCount}
            active={mailboxFilter === "shared"}
            onClick={() => setMailboxFilter((m) => (m === "shared" ? "all" : "shared"))}
          />
          <ChannelTab
            label="Personal"
            count={personalCount}
            active={mailboxFilter === "personal"}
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
                  "rounded px-2 py-0.5 text-[11px] font-medium capitalize transition-colors",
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
            <RiExternalLinkLine className="size-3.5" /> Open the full call log (recordings &amp; transcripts)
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
                <button type="button" onClick={() => pickFilter(null)} className="text-primary hover:underline">
                  Show all channels
                </button>
              ) : view !== "all" ? (
                <button type="button" onClick={() => setView("all")} className="text-primary hover:underline">
                  Show all conversations
                </button>
              ) : (
                <button type="button" onClick={() => setNewOpen(true)} className="text-primary hover:underline">
                  Start a conversation
                </button>
              )}
            </div>
          ) : (
            <ul className="divide-y">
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
            draftSignal={draftSignal}
            onBack={() => setMobileThread(false)}
            onSent={afterSend}
            onDone={(done) => (selection.mode === "conversation" ? markDone(selection.conv, done) : Promise.resolve())}
            onAssign={(id, name) => (selection.mode === "conversation" ? assign(selection.conv, id, name) : Promise.resolve())}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <RiChat1Line className="size-6" />
            </span>
            <div>
              <p className="font-medium">Select a conversation</p>
              <p className="text-sm text-muted-foreground">Pick one on the left, or start a new one.</p>
            </div>
            <Button size="sm" onClick={() => setNewOpen(true)}>
              <RiUserAddLine className="size-4" /> New conversation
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
              title={`Show ${kaishaName}`}
              aria-label={`Show ${kaishaName}`}
              className="flex items-center justify-center rounded-md p-1 transition-colors hover:bg-muted"
            >
              <KaishaAvatar className="size-7 rounded-md" />
            </button>
            <span className="mt-1 text-[10px] font-medium tracking-wide text-muted-foreground [writing-mode:vertical-rl]">
              {kaishaName}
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
              onUseDraft={(text, channel) => setDraftSignal({ text, channel, nonce: Date.now() })}
              onCollapse={() => setCopilotCollapsed(true)}
            />
          </aside>
        )
      ) : null}
      </div>

      {newOpen ? (
        <NewConversationDialog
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
