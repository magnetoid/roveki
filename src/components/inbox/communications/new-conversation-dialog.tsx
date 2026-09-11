"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  RiArrowLeftLine,
  RiLoader4Line,
  RiSearchLine,
  RiSendPlaneLine,
  RiSparkling2Line,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalHeader } from "@/components/ui/modal";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { Eyebrow } from "@/components/briefing/primitives";
import { channelMeta as chan, OUTBOUND_CHANNELS } from "@/lib/channels";
import {
  channelReachability,
  firstSendable,
  unreachableSummary,
  type ChannelReach,
} from "@/lib/messaging/reachability";
import type { ContactReason } from "@/lib/messaging/consent-reason";
import { looksEmail, looksPhone } from "@/lib/validate";
import { textToHtml, htmlToText } from "@/lib/html";
import { AiEditMenu } from "./ai-edit-menu";
import { ChannelChips } from "./channel-chips";
import { RecipientRow } from "./recipient-row";
import { hitName, type SearchHit, type Selection } from "./types";

/** A staged recipient: a real contact, or a raw address typed by the operator. */
interface Staged {
  customerKey: string | null;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
}

/** What the consent preflight came back with, stamped with the contact it is
 *  about so a slow response can never be read against a newer recipient. */
interface Preflight {
  customerKey: string;
  telegramChatId: string | null;
  consent: Record<string, { ok: boolean; reason: ContactReason | null }>;
}

/** Creatable combobox: search existing contacts, or type a raw email/phone —
 * then compose and send right here (channel picker, subject, AI draft, ⌘⏎). */
export function NewConversationDialog({
  onClose,
  onSent,
  aiConfigured,
  channelReady,
}: {
  onClose: () => void;
  /** Called after a message is actually sent, with the new selection to open. */
  onSent: (sel: Extract<Selection, { mode: "new" }>) => void | Promise<void>;
  /** Whether an AI provider is configured. Graceful-off: with none, the AI
   *  actions are absent rather than offered and answering 503. */
  aiConfigured: boolean;
  /** Which providers are connected, keyed by channel. Server-only credential
   *  reads, so they arrive threaded from /inbox rather than fetched on open —
   *  same shape the campaign builder already takes as `channelReady`. */
  channelReady: Record<string, boolean>;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  // Once a recipient is staged the modal becomes a full composer: pick a channel,
  // write, and send — all in one place.
  const [staged, setStaged] = useState<Staged | null>(null);
  const [preflight, setPreflight] = useState<Preflight | null>(null);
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
        // The order is the SQL's (total_spent desc, then key) — the most
        // valuable match first. Never re-rank it here.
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

  // Consent preflight, once a KNOWN contact is staged. Before this, a "Do not
  // contact" tag was discovered as a 403 after the whole message had been
  // written. A typed address has no profile to ask about, so it is skipped —
  // the send route resolves and re-checks that case itself.
  const stagedKey = staged?.customerKey ?? null;
  useEffect(() => {
    if (!stagedKey) return;
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/inbox/reachability?customerKey=${encodeURIComponent(stagedKey)}`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        const d = (await res.json().catch(() => ({}))) as Partial<Preflight>;
        if (d.consent) setPreflight({ customerKey: stagedKey, telegramChatId: d.telegramChatId ?? null, consent: d.consent });
      } catch {
        // A failed preflight must not block composing: the chips fall back to
        // address-and-provider truth and the send route stays authoritative.
      }
    })();
    return () => ctrl.abort();
  }, [stagedKey]);

  const raw = q.trim();
  const rawIsEmail = looksEmail(raw);
  const rawIsPhone = looksPhone(raw);
  const isEmail = channel === "email";

  /** What each channel can and can't do for THIS recipient, in one place. */
  function reachFor(s: Staged | null, pre: Preflight | null): Record<string, ChannelReach> {
    const fresh = pre && s?.customerKey === pre.customerKey ? pre : null;
    return channelReachability({
      channels: OUTBOUND_CHANNELS,
      providers: channelReady,
      addresses: {
        email: s?.email ?? null,
        phone: s?.phone ?? null,
        // Telegram is addressed by the chat id from their last inbound message,
        // never by a phone number — so an unanswered preflight means "we don't
        // know of a chat", which is the honest answer.
        telegramChatId: fresh?.telegramChatId ?? null,
      },
      consent: fresh?.consent,
    });
  }
  const reach = reachFor(staged, preflight);
  /** The staged contact's Telegram chat id, behind the SAME freshness guard
   *  reachFor uses — a preflight still in flight for a previous recipient must
   *  never address a send to this one. Null means "no chat on record", which is
   *  what the send route needs in order to run its own lookup. */
  const telegramChatId =
    preflight && staged?.customerKey === preflight.customerKey ? preflight.telegramChatId : null;
  const blocked = channel ? !reach[channel]?.ok : true;

  function stage(s: Staged) {
    setStaged(s);
    setPreflight(null);
    // Land on a chip that can actually carry a message. Consent isn't known yet
    // (the preflight is one round-trip behind), so this skips dead providers and
    // missing addresses; a consent block arrives as a reason under the row.
    setChannel(firstSendable(reachFor(s, null), OUTBOUND_CHANNELS));
  }
  function stageRaw() {
    if (!rawIsEmail && !rawIsPhone) return;
    stage({
      customerKey: null,
      name: raw,
      company: null,
      email: rawIsEmail ? raw : null,
      phone: rawIsPhone ? raw : null,
    });
  }
  function reset() {
    setStaged(null);
    setPreflight(null);
    setChannel(null);
    setBody("");
    setSubject("");
  }
  /** Switching channels converts the draft between HTML and plain text. Without
   *  it, an email draft moved to SMS put raw `<p>` tags in the textarea — and
   *  then in the customer's message. */
  function pickChannel(next: string) {
    const toEmail = next === "email";
    if (toEmail !== isEmail && body) setBody(toEmail ? textToHtml(body) : htmlToText(body));
    setChannel(next);
  }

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
    // Telegram is addressed by CHAT ID, never by phone. Sending the phone as
    // `to` did not merely mis-address the send — POST /api/inbox/send only
    // resolves the customer's real chat id when `to` arrives empty, so a phone
    // here actively defeated that lookup and handed the provider a number it
    // cannot route. Null when unknown, so the server falls back as designed.
    const address =
      channel === "email" ? staged.email : channel === "telegram" ? telegramChatId : staged.phone;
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
  // went. Guarding here covers all three (ModalHeader's X inherits this handler).
  return (
    <Modal open onClose={() => !sending && onClose()} size="2xl" panelClassName="p-0" closeOnBackdrop={!sending}>
      {!staged ? (
        /* Step 1 — pick a recipient */
        <>
          <ModalHeader title="New message" description="Reach a contact on their best channel." />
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
            <div className="mt-2 max-h-[46vh] space-y-1 overflow-y-auto">
              {loading ? (
                <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                  <RiLoader4Line className="mr-1.5 inline size-4 animate-spin" /> Searching…
                </p>
              ) : null}
              {hits.map((h) => (
                <RecipientRow
                  key={h.customerKey}
                  variant="result"
                  name={hitName(h)}
                  company={h.company}
                  sub={h.email ?? h.phone ?? h.customerKey}
                  // The real lifecycle vocabulary (New / Active / At-Risk /
                  // Lapsed / Churned), not a word invented to look good.
                  badge={h.lifecycleStage}
                  email={h.email}
                  phone={h.phone}
                  onClick={() =>
                    stage({
                      customerKey: h.customerKey,
                      name: hitName(h),
                      company: h.company,
                      email: h.email,
                      phone: h.phone,
                    })
                  }
                />
              ))}
              {/* Always present, not conditional on the text already parsing:
                  this row is how the "you can message someone who isn't a
                  contact yet" affordance is taught, and a row that only appears
                  once you have already typed a valid address teaches nobody. */}
              <RecipientRow
                variant="create"
                name={rawIsEmail || rawIsPhone ? `Message ${raw}` : "Message a new recipient"}
                sub={
                  rawIsEmail
                    ? "New recipient · email"
                    : rawIsPhone
                      ? "New recipient · phone"
                      : "type a full email or phone number"
                }
                disabled={!rawIsEmail && !rawIsPhone}
                onClick={stageRaw}
              />
              {!loading && hits.length === 0 && !rawIsEmail && !rawIsPhone && raw.length >= 2 ? (
                <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                  No contacts. Type a full email or phone number to message someone new.
                </p>
              ) : null}
              {raw.length < 2 ? (
                <p className="px-2 py-6 text-center text-sm text-muted-foreground">Start typing to search your contacts.</p>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        /* Step 2 — compose + send. No sub-line here: the staged bar below says
           who this is going to, which is the only thing the step-1 sub taught. */
        <>
          <ModalHeader title="New message" />

          <RecipientRow
            variant="staged"
            name={staged.name}
            company={staged.company}
            sub={[staged.email, staged.phone].filter(Boolean).join(" · ") || "New recipient"}
            action={
              <button
                type="button"
                onClick={reset}
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <RiArrowLeftLine className="size-3.5" /> Change
              </button>
            }
          />

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            <div>
              <Eyebrow className="mb-1.5">Channel</Eyebrow>
              {/* Every channel is shown, including the ones that can't be used:
                  a chip that explains itself teaches what to fix, a chip that is
                  simply absent looks like a feature this app doesn't have. */}
              <ChannelChips channels={OUTBOUND_CHANNELS} value={channel} onChange={pickChannel} state={reach} />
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
                  <RichTextEditor
                    value={body}
                    onChange={setBody}
                    minHeight="7rem"
                    placeholder="Write an email…"
                    onSubmitShortcut={send}
                  />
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
              // Not "no email or phone on file" — that was only ever one of the
              // reasons, and it named the wrong one whenever the real problem
              // was a disconnected provider.
              <p className="rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                {unreachableSummary(reach, OUTBOUND_CHANNELS) ?? "No way to reach this contact."}
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-muted/20 px-4 py-3">
            <div className="flex items-center gap-1">
              {/* Needs a real profile to draft from, and a provider to draft
                  with — hidden rather than offered and refused. */}
              {staged.customerKey && channel && aiConfigured ? (
                <Button variant="ghost" size="sm" onClick={draft} disabled={drafting}>
                  {drafting ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiSparkling2Line className="size-3.5" />}
                  Draft with AI
                </Button>
              ) : null}
              {channel && aiConfigured ? (
                <AiEditMenu channel={channel} body={body} onBody={setBody} onSubject={setSubject} size="sm" />
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden text-[11px] text-muted-foreground sm:inline">⌘⏎ to send</span>
              <Button size="sm" onClick={send} disabled={sending || !channel || blocked}>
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
