"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiCloseLine, RiLoader4Line, RiSendPlaneLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatRelative } from "@/lib/format";

interface Msg {
  id: number;
  direction: string;
  body: string;
  createdAt: string | Date | null;
  userName: string | null;
}

export function ChatConversation({
  sessionId,
  messages,
  status,
}: {
  sessionId: number;
  messages: Msg[];
  status: string;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);

  // Poll for new visitor messages while the conversation is open.
  useEffect(() => {
    if (status === "closed") return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [router, status]);

  async function post(payload: Record<string, unknown>) {
    return fetch(`/api/chat/${sessionId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  async function send() {
    if (!body.trim()) return;
    setSending(true);
    try {
      const res = await post({ body });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? "Send failed");
      }
      setBody("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Send failed");
    } finally {
      setSending(false);
    }
  }

  async function close() {
    const res = await post({ action: "close" });
    if (res.ok) {
      toast.success("Conversation closed");
      router.refresh();
    } else toast.error("Failed to close");
  }

  return (
    <div className="flex h-[60vh] flex-col rounded-lg border bg-card">
      <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">No messages yet.</p>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={cn(
                "max-w-[75%] rounded-lg px-3 py-2 text-sm",
                m.direction === "out" ? "ml-auto bg-primary text-primary-foreground" : "mr-auto bg-muted",
              )}
            >
              <div className="whitespace-pre-wrap break-words">{m.body}</div>
              <div
                suppressHydrationWarning
                className={cn(
                  "mt-0.5 text-[10px]",
                  m.direction === "out" ? "text-primary-foreground/70" : "text-muted-foreground",
                )}
              >
                {m.direction === "out" ? (m.userName ?? "Staff") : "Visitor"} · {formatRelative(m.createdAt)}
              </div>
            </div>
          ))
        )}
      </div>

      {status === "closed" ? (
        <div className="border-t p-3 text-center text-sm text-muted-foreground">This conversation is closed.</div>
      ) : (
        <div className="flex items-end gap-2 border-t p-3">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={2}
            placeholder="Reply to the visitor…"
            className="flex-1 resize-none rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          <Button size="sm" onClick={send} disabled={sending || !body.trim()}>
            {sending ? <RiLoader4Line className="animate-spin" /> : <RiSendPlaneLine />}
          </Button>
          <Button size="sm" variant="outline" onClick={close} title="Close conversation">
            <RiCloseLine className="size-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
