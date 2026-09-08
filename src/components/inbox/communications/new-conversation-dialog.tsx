"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  RiArrowLeftLine,
  RiLoader4Line,
  RiMailLine,
  RiMessage2Line,
  RiSearchLine,
  RiSendPlaneLine,
  RiSparkling2Line,
  RiUserAddLine,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalHeader } from "@/components/ui/modal";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { initials } from "@/lib/format";
import { channelMeta as chan, OUTBOUND_CHANNELS } from "@/lib/channels";
import { looksEmail, looksPhone } from "@/lib/validate";
import { textToHtml, htmlToText } from "@/lib/html";
import { cn } from "@/lib/utils";
import { AiEditMenu } from "./ai-edit-menu";
import { hitName, type SearchHit, type Selection } from "./types";

/** Creatable combobox: search existing contacts, or type a raw email/phone —
 * then compose and send right here (channel picker, subject, AI draft, ⌘⏎). */
export function NewConversationDialog({
  onClose,
  onSent,
}: {
  onClose: () => void;
  /** Called after a message is actually sent, with the new selection to open. */
  onSent: (sel: Extract<Selection, { mode: "new" }>) => void | Promise<void>;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  // Once a recipient is staged the modal becomes a full composer: pick a channel,
  // write, and send — all in one place.
  const [staged, setStaged] = useState<{
    customerKey: string | null;
    name: string;
    email: string | null;
    phone: string | null;
  } | null>(null);
  const [channel, setChannel] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState(""); // HTML for email, plain for others
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false); // synchronous in-flight guard — `disabled={sending}` can't stop a double ⌘⏎ within one render frame
  const [drafting, setDrafting] = useState(false);

  useEffect(() => {
    if (staged) return; // recipient chosen — pause search
    const query = q.trim();
    const ctrl = new AbortController();
    const id = setTimeout(async () => {
      if (query.length < 2) {
        setHits([]);
        return;
      }
      setLoading(true);
      try {
        const res = await fetch(`/api/customers/search?q=${encodeURIComponent(query)}`, { signal: ctrl.signal });
        const d = (await res.json().catch(() => ({}))) as { results?: SearchHit[]; customers?: SearchHit[] };
        setHits(d.results ?? d.customers ?? []);
      } catch {
        /* aborted or failed */
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [q, staged]);

  const raw = q.trim();
  const rawIsEmail = looksEmail(raw);
  const rawIsPhone = looksPhone(raw);
  const isEmail = channel === "email";

  function stage(s: { customerKey: string | null; name: string; email: string | null; phone: string | null }) {
    setStaged(s);
    setChannel(s.email ? "email" : s.phone ? "sms" : null); // sensible default
  }
  function stageRaw() {
    if (!rawIsEmail && !rawIsPhone) return;
    stage({ customerKey: null, name: raw, email: rawIsEmail ? raw : null, phone: rawIsPhone ? raw : null });
  }
  function reset() {
    setStaged(null);
    setChannel(null);
    setBody("");
    setSubject("");
  }
  const reachable = (c: string) => (c === "email" ? !!staged?.email : !!staged?.phone);

  async function draft() {
    if (!staged?.customerKey || !channel || drafting) return;
    setDrafting(true);
    try {
      const res = await fetch("/api/inbox/draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customerKey: staged.customerKey, channel }),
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
    if (!staged || !channel) return;
    if (sendingRef.current) return; // already sending — ignore a double ⌘⏎
    const address = channel === "email" ? staged.email : staged.phone;
    const plain = isEmail ? htmlToText(body) : body;
    if (!plain.trim()) return toast.error("Write a message first");
    if (!staged.customerKey && !address) return toast.error("No recipient address");
    sendingRef.current = true;
    setSending(true);
    try {
      const res = await fetch("/api/inbox/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerKey: staged.customerKey ?? undefined,
          to: address ?? undefined,
          channel,
          subject: isEmail ? subject || undefined : undefined,
          body: isEmail ? body : plain,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || d.ok === false) throw new Error(d.error ?? "Send failed");
      toast.success("Sent");
      await onSent({ mode: "new", customerKey: staged.customerKey, name: staged.name, address: address ?? "", channel });
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Send failed");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  // The guard belongs on `onClose`, not only on closeOnBackdrop: that prop blocks
  // the backdrop alone, so Escape and the X both tore the dialog down while a
  // message was still being sent — leaving the operator with no idea whether it
  // went. Guarding here covers all three.
  return (
    <Modal open onClose={() => !sending && onClose()} size="2xl" panelClassName="p-0" closeOnBackdrop={!sending}>
      <ModalHeader title="New message" description="Reach a contact on their best channel." />

      {!staged ? (
        /* Step 1 — pick a recipient */
        <div className="p-3">
          <div className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2 focus-within:ring-2 focus-within:ring-ring">
            <RiSearchLine className="size-4 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search a contact, or type an email / phone…"
              className="flex-1 bg-transparent text-sm outline-none"
              onKeyDown={(e) => {
                if (e.key === "Enter" && (rawIsEmail || rawIsPhone) && hits.length === 0) stageRaw();
              }}
            />
          </div>
          <div className="mt-2 max-h-[46vh] space-y-0.5 overflow-y-auto">
            {loading ? (
              <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                <RiLoader4Line className="mr-1.5 inline size-4 animate-spin" /> Searching…
              </p>
            ) : null}
            {hits.map((h) => (
              <button
                key={h.customerKey}
                type="button"
                onClick={() => stage({ customerKey: h.customerKey, name: hitName(h), email: h.email, phone: h.phone })}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
                  {initials(hitName(h))}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{hitName(h)}</span>
                  <span className="block truncate text-xs text-muted-foreground">{h.email ?? h.phone ?? h.customerKey}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground/70">
                  {h.email ? <RiMailLine className="size-3.5" /> : null}
                  {h.phone ? <RiMessage2Line className="size-3.5" /> : null}
                </span>
              </button>
            ))}
            {rawIsEmail || rawIsPhone ? (
              <button
                type="button"
                onClick={stageRaw}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <RiUserAddLine className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">Message {raw}</span>
                  <span className="block text-xs text-muted-foreground">New recipient · {rawIsEmail ? "email" : "phone"}</span>
                </span>
              </button>
            ) : null}
            {!loading && hits.length === 0 && !rawIsEmail && !rawIsPhone && raw.length >= 2 ? (
              <p className="px-2 py-6 text-center text-sm text-muted-foreground">No contacts. Type a full email or phone number to message someone new.</p>
            ) : null}
            {raw.length < 2 ? (
              <p className="px-2 py-6 text-center text-sm text-muted-foreground">Start typing to search your contacts.</p>
            ) : null}
          </div>
        </div>
      ) : (
        /* Step 2 — compose + send */
        <>
          <div className="flex shrink-0 items-center gap-3 border-b px-4 py-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground">
              {initials(staged.name)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{staged.name}</div>
              <div className="truncate text-xs text-muted-foreground">
                {[staged.email, staged.phone].filter(Boolean).join(" · ") || "New recipient"}
              </div>
            </div>
            <button
              type="button"
              onClick={reset}
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <RiArrowLeftLine className="size-3.5" /> Change
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Channel</p>
              <div className="flex flex-wrap gap-1.5">
                {OUTBOUND_CHANNELS.map((c) => {
                  const m = chan(c);
                  const ok = reachable(c);
                  const active = channel === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      disabled={!ok}
                      onClick={() => setChannel(c)}
                      title={ok ? m.label : c === "email" ? "No email on file" : "No phone on file"}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm transition-all",
                        active
                          ? "border-primary bg-primary/5 font-medium ring-1 ring-primary/25"
                          : "border-border hover:bg-muted",
                        !ok && "cursor-not-allowed opacity-40 hover:bg-transparent",
                      )}
                    >
                      <m.Icon className={cn("size-4", active ? m.accent : "text-muted-foreground")} />
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {channel ? (
              <>
                {isEmail ? (
                  <input
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Subject"
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                ) : null}
                {isEmail ? (
                  <RichTextEditor value={body} onChange={setBody} minHeight="7rem" placeholder="Write an email…" />
                ) : (
                  <textarea
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder={`Write a ${chan(channel).label} message…`}
                    rows={5}
                    className="w-full resize-none rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") send();
                    }}
                  />
                )}
              </>
            ) : (
              <p className="rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                No email or phone on file for this contact.
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-muted/20 px-4 py-3">
            <div className="flex items-center gap-1">
              {staged.customerKey && channel ? (
                <Button variant="ghost" size="sm" onClick={draft} disabled={drafting}>
                  {drafting ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiSparkling2Line className="size-3.5" />}
                  Draft with AI
                </Button>
              ) : null}
              {channel ? (
                <AiEditMenu channel={channel} body={body} onBody={setBody} onSubject={setSubject} size="sm" />
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden text-[11px] text-muted-foreground sm:inline">⌘⏎ to send</span>
              <Button size="sm" onClick={send} disabled={sending || !channel}>
                {sending ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiSendPlaneLine className="size-3.5" />}
                Send{channel ? ` ${chan(channel).label}` : ""}
              </Button>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}
