"use client";

/**
 * In-app live-chat playground. Runs a REAL end-to-end round-trip against the same
 * public widget API a website visitor uses: the left "Visitor" pane creates a
 * session and sends messages with the publishable site key; the right "CRM" pane
 * is the staff side (reply via the authenticated chat API). Both panes share one
 * polled message stream so you can watch a message travel visitor → CRM → reply →
 * visitor, exactly as it does in production. The session is a real conversation and
 * also shows up in Conversations.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  RiChat1Line,
  RiSendPlaneLine,
  RiRefreshLine,
  RiUser3Line,
  RiLoader4Line,
  RiInboxLine,
  RiCustomerService2Line,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Msg {
  id: number;
  direction: string; // "in" = visitor, "out" = staff
  body: string;
}

export function ChatPlayground({
  siteKey,
  greeting,
  accent,
}: {
  siteKey: string;
  greeting: string;
  accent: string;
}) {
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [starting, setStarting] = useState(false);
  const [visitorText, setVisitorText] = useState("");
  const [staffText, setStaffText] = useState("");
  const [busyVisitor, setBusyVisitor] = useState(false);
  const [busyStaff, setBusyStaff] = useState(false);
  const lastId = useRef(0);
  const visitorEnd = useRef<HTMLDivElement>(null);
  const crmEnd = useRef<HTMLDivElement>(null);

  const widget = useCallback(
    (path: string, opts: RequestInit = {}) => {
      const headers: Record<string, string> = { ...(opts.headers as Record<string, string>), "X-Chat-Key": siteKey };
      if (opts.body) headers["Content-Type"] = "application/json";
      return fetch(path, { ...opts, headers, cache: "no-store" }).then((r) => r.json().catch(() => ({})));
    },
    [siteKey],
  );

  const poll = useCallback(async () => {
    const t = token;
    if (!t) return;
    const r = (await widget(`/api/widget/poll?token=${encodeURIComponent(t)}&after=${lastId.current}`)) as {
      messages?: Msg[];
    };
    if (r.messages && r.messages.length) {
      for (const m of r.messages) if (m.id > lastId.current) lastId.current = m.id;
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const fresh = r.messages!.filter((m) => !seen.has(m.id));
        return fresh.length ? [...prev, ...fresh] : prev;
      });
    }
  }, [token, widget]);

  // Poll the shared stream every 3s while a session is live.
  useEffect(() => {
    if (!token) return;
    void poll();
    const id = setInterval(() => void poll(), 3000);
    return () => clearInterval(id);
  }, [token, poll]);

  // Keep both panes scrolled to the newest message.
  useEffect(() => {
    visitorEnd.current?.scrollIntoView({ block: "end" });
    crmEnd.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  async function start() {
    setStarting(true);
    try {
      const r = (await widget("/api/widget/session", {
        method: "POST",
        // A placeholder email so the test works even when "require email" is on.
        body: JSON.stringify({ name: "Playground visitor", email: "playground@derma-crm.test", pageUrl: "/chat/playground" }),
      })) as { token?: string; sessionId?: number; error?: string };
      if (!r.token || !r.sessionId) throw new Error(r.error ?? "Could not start a session");
      lastId.current = 0;
      setMessages([]);
      setSessionId(r.sessionId);
      setToken(r.token);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not start a session");
    } finally {
      setStarting(false);
    }
  }

  function reset() {
    setToken(null);
    setSessionId(null);
    setMessages([]);
    lastId.current = 0;
    setVisitorText("");
    setStaffText("");
  }

  async function sendVisitor() {
    const body = visitorText.trim();
    if (!body || !token || busyVisitor) return;
    setBusyVisitor(true);
    setVisitorText("");
    try {
      const r = (await widget("/api/widget/message", {
        method: "POST",
        body: JSON.stringify({ token, body }),
      })) as { ok?: boolean; error?: string };
      if (r.error) throw new Error(r.error);
      await poll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Send failed");
      setVisitorText(body);
    } finally {
      setBusyVisitor(false);
    }
  }

  async function sendStaff() {
    const body = staffText.trim();
    if (!body || !sessionId || busyStaff) return;
    setBusyStaff(true);
    setStaffText("");
    try {
      const res = await fetch(`/api/chat/${sessionId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || d.ok === false) throw new Error(d.error ?? "Reply failed");
      await poll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Reply failed");
      setStaffText(body);
    } finally {
      setBusyStaff(false);
    }
  }

  const active = Boolean(token && sessionId);

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3">
        {!active ? (
          <Button onClick={start} disabled={starting}>
            {starting ? <RiLoader4Line className="size-4 animate-spin" /> : <RiChat1Line className="size-4" />}
            Start a test chat
          </Button>
        ) : (
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <span className="size-1.5 rounded-full bg-emerald-500" /> Session #{sessionId} live
            </span>
            <Button variant="outline" size="sm" onClick={reset}>
              <RiRefreshLine className="size-4" /> New session
            </Button>
            <Button variant="outline" size="sm" render={<Link href={`/chat/${sessionId}`} />}>
              Open session view
            </Button>
            <Button variant="outline" size="sm" render={<Link href="/inbox?channel=chat" />}>
              <RiInboxLine className="size-4" /> Conversations
            </Button>
          </>
        )}
        <p className="ml-auto text-xs text-muted-foreground">
          A real round-trip — messages travel through the same public widget API your website uses.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Visitor pane */}
        <div className="flex h-[28rem] flex-col overflow-hidden rounded-xl border bg-card shadow-sm">
          <div className="flex items-center gap-2 px-4 py-2.5 text-white" style={{ backgroundColor: accent }}>
            <RiChat1Line className="size-4" />
            <span className="text-sm font-semibold">{greeting}</span>
            <span className="ml-auto rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-medium">Visitor</span>
          </div>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-muted/20 p-3">
            {!active ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Start a test chat to open a session.</p>
            ) : messages.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Say hello as the visitor…</p>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={cn("flex", m.direction === "in" ? "justify-end" : "justify-start")}>
                  <div
                    className={cn(
                      "max-w-[80%] rounded-2xl px-3 py-2 text-sm",
                      m.direction === "in" ? "rounded-br-sm text-white" : "rounded-bl-sm border bg-card",
                    )}
                    style={m.direction === "in" ? { backgroundColor: accent } : undefined}
                  >
                    <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  </div>
                </div>
              ))
            )}
            <div ref={visitorEnd} />
          </div>
          <div className="flex gap-2 border-t p-2">
            <input
              value={visitorText}
              onChange={(e) => setVisitorText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") sendVisitor();
              }}
              disabled={!active}
              placeholder={active ? "Type as the visitor…" : "Start a session first"}
              className="h-9 flex-1 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            />
            <Button size="sm" onClick={sendVisitor} disabled={!active || busyVisitor}>
              <RiSendPlaneLine className="size-4" />
            </Button>
          </div>
        </div>

        {/* CRM / staff pane */}
        <div className="flex h-[28rem] flex-col overflow-hidden rounded-xl border bg-card shadow-sm">
          <div className="flex items-center gap-2 border-b px-4 py-2.5">
            <RiCustomerService2Line className="size-4 text-muted-foreground" />
            <span className="text-sm font-semibold">In the CRM</span>
            <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              You (staff)
            </span>
          </div>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
            {!active ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                The visitor&rsquo;s messages land here in real time — reply and watch it reach the widget.
              </p>
            ) : messages.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Waiting for the visitor…</p>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={cn("flex", m.direction === "out" ? "justify-end" : "justify-start")}>
                  <div className="max-w-[80%]">
                    <div
                      className={cn(
                        "rounded-2xl px-3 py-2 text-sm",
                        m.direction === "out"
                          ? "rounded-br-sm bg-primary text-primary-foreground"
                          : "rounded-bl-sm border bg-card",
                      )}
                    >
                      <p className="whitespace-pre-wrap break-words">{m.body}</p>
                    </div>
                    <div className={cn("mt-0.5 flex items-center gap-1 text-[10px] text-muted-foreground", m.direction === "out" ? "justify-end" : "justify-start")}>
                      {m.direction === "out" ? <RiCustomerService2Line className="size-2.5" /> : <RiUser3Line className="size-2.5" />}
                      {m.direction === "out" ? "Staff reply" : "Visitor"}
                    </div>
                  </div>
                </div>
              ))
            )}
            <div ref={crmEnd} />
          </div>
          <div className="flex gap-2 border-t p-2">
            <input
              value={staffText}
              onChange={(e) => setStaffText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") sendStaff();
              }}
              disabled={!active}
              placeholder={active ? "Reply as staff…" : "Start a session first"}
              className="h-9 flex-1 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            />
            <Button size="sm" onClick={sendStaff} disabled={!active || busyStaff}>
              <RiSendPlaneLine className="size-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
