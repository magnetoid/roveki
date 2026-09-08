"use client";

import { useState, useRef, useEffect, type ReactNode } from "react";
import {
  RiAddLine,
  RiArrowDownSLine,
  RiArrowRightLine,
  RiCheckLine,
  RiCloseLine,
  RiLoader4Line,
  RiMicLine,
  RiMicOffLine,
  RiSendPlaneLine,
  RiSparkling2Line,
  RiVolumeMuteLine,
  RiVolumeUpLine,
} from "@/lib/icons/remix-shim";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { KaishaAvatar } from "@/components/kaisha-avatar";
import { useBranding } from "@/components/branding-provider";
import { AGENT_MODELS, DEFAULT_AGENT_MODEL, isAllowedAgentModel } from "@/lib/agent/agent-models";
import { cn } from "@/lib/utils";

/* ---- Web Speech API (browser voice in/out) — minimal typing, no dependency ---- */
type SpeechRecEvent = { results?: Array<Array<{ transcript?: string }>> };
interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecEvent) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}
function getSpeechRecognition(): (new () => SpeechRec) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
/** Strip markdown so spoken replies don't read out asterisks/backticks. */
function stripMd(s: string): string {
  return s.replace(/```[\s\S]*?```/g, " code block ").replace(/[*_`#>[\]()]/g, " ").replace(/\s+/g, " ").trim();
}

type ProposalStatus = "pending" | "applied" | "skipped";
interface Proposal {
  id: string;
  label: string;
  action: unknown;
  status: ProposalStatus;
}
interface Msg {
  role: "user" | "assistant";
  content: string;
  proposals?: Proposal[];
}

/** Minimal inline markdown → bold, italic, `code`, [links](url). */
function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\))/g;
  let last = 0;
  let i = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[2]) nodes.push(<strong key={i++} className="font-semibold">{m[2]}</strong>);
    else if (m[3]) nodes.push(<em key={i++}>{m[3]}</em>);
    else if (m[4])
      nodes.push(
        <code key={i++} className="rounded-md bg-violet-500/10 px-1.5 py-0.5 font-mono text-[0.82em] text-violet-700 dark:text-violet-300">
          {m[4]}
        </code>,
      );
    else if (m[6])
      nodes.push(
        <a key={i++} href={m[6]} className="font-medium text-violet-600 underline decoration-violet-400/40 underline-offset-2 transition-colors hover:decoration-violet-500 dark:text-violet-400">
          {m[5]}
        </a>,
      );
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** Block markdown: fenced code, paragraphs, bullet/numbered lists, headings. */
function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let key = 0;
  const segments = text.split(/(```[\s\S]*?```)/g);

  for (const seg of segments) {
    if (seg.startsWith("```")) {
      const body = seg.replace(/^```[a-zA-Z0-9]*\n?/, "").replace(/```$/, "");
      blocks.push(
        <pre key={key++} className="overflow-x-auto rounded-xl border border-border/70 bg-muted/50 p-3 text-[12.5px] leading-relaxed">
          <code className="font-mono">{body.replace(/\n$/, "")}</code>
        </pre>,
      );
      continue;
    }
    const lines = seg.split("\n");
    let list: { type: "ul" | "ol"; items: string[] } | null = null;
    const flush = () => {
      if (!list) return;
      const items = list.items.map((it, i) => (
        <li key={i} className="leading-relaxed marker:text-violet-400">{renderInline(it)}</li>
      ));
      blocks.push(
        list.type === "ul" ? (
          <ul key={key++} className="ml-1 list-inside list-disc space-y-1">{items}</ul>
        ) : (
          <ol key={key++} className="ml-1 list-inside list-decimal space-y-1">{items}</ol>
        ),
      );
      list = null;
    };
    for (const raw of lines) {
      const line = raw.trimEnd();
      const bullet = line.match(/^\s*[-*]\s+(.*)/);
      const numbered = line.match(/^\s*\d+\.\s+(.*)/);
      const heading = line.match(/^(#{1,3})\s+(.*)/);
      if (bullet) {
        if (list?.type !== "ul") { flush(); list = { type: "ul", items: [] }; }
        list.items.push(bullet[1]);
      } else if (numbered) {
        if (list?.type !== "ol") { flush(); list = { type: "ol", items: [] }; }
        list.items.push(numbered[1]);
      } else {
        flush();
        if (heading) {
          const big = heading[1].length <= 2;
          blocks.push(
            <p key={key++} className={cn("font-semibold text-foreground", big ? "text-[15px]" : "text-sm")}>
              {renderInline(heading[2])}
            </p>,
          );
        } else if (line.trim()) {
          blocks.push(<p key={key++} className="leading-relaxed">{renderInline(line)}</p>);
        }
      }
    }
    flush();
  }
  return <div className="space-y-2.5 text-sm">{blocks}</div>;
}

/** Kaisha's avatar — the photo at /kaisha.png with a gradient-spark fallback. */
function KaishaMark({ className }: { className?: string }) {
  return <KaishaAvatar className={className} />;
}

/** Starter prompts shown on the empty state — click to send. */
const SUGGESTIONS = [
  "Who's overdue for a reorder?",
  "Top 5 customers by spend",
  "Which deals are stuck?",
  "Draft a win-back for a lapsed VIP",
];

/** Full-height Kaisha copilot chat. Read tools answer instantly; write actions
 * arrive as proposals the user approves. Used by the /kaisha page. */
export function AgentChat() {
  const kaishaName = useBranding().aiName || "Kaisha";
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [model, setModel] = useState<string>(DEFAULT_AGENT_MODEL);
  const [modelMenu, setModelMenu] = useState(false);
  const [talk, setTalk] = useState(false);
  const [listening, setListening] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [tipDismissed, setTipDismissed] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRec | null>(null);
  const loadedRef = useRef(false);

  const currentModel = AGENT_MODELS.find((m) => m.id === model) ?? AGENT_MODELS[0];

  // Load persisted prefs off the render path (no setState in an effect body).
  useEffect(() => {
    const t = setTimeout(() => {
      const m = localStorage.getItem("kaisha.model");
      if (m && isAllowedAgentModel(m)) setModel(m);
      if (localStorage.getItem("kaisha.talk") === "1") setTalk(true);
      loadedRef.current = true;
    }, 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => { if (loadedRef.current) localStorage.setItem("kaisha.model", model); }, [model]);
  useEffect(() => { if (loadedRef.current) localStorage.setItem("kaisha.talk", talk ? "1" : "0"); }, [talk]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);

  // Stop any speech/mic when the chat unmounts.
  useEffect(() => () => { try { window.speechSynthesis?.cancel(); recognitionRef.current?.stop(); } catch { /* noop */ } }, []);

  function speak(text: string) {
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      synth.cancel();
      synth.speak(new SpeechSynthesisUtterance(stripMd(text).slice(0, 4000)));
    } catch { /* speech is best-effort */ }
  }

  function toggleListen() {
    if (listening) { recognitionRef.current?.stop(); return; }
    const Rec = getSpeechRecognition();
    if (!Rec) return toast.error("Voice input isn't supported in this browser.");
    const rec = new Rec();
    rec.lang = "en-GB";
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (e) => {
      const t = e.results?.[0]?.[0]?.transcript ?? "";
      if (t) setInput((prev) => (prev ? prev.trimEnd() + " " : "") + t);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    try { rec.start(); } catch { setListening(false); }
  }

  async function send(text?: string) {
    const content = (text ?? input).trim();
    if (!content || loading) return;
    const next: Msg[] = [...messages, { role: "user", content }];
    setMessages(next);
    setInput("");
    setLoading(true);
    setSuggestions([]);
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: next.map((m) => ({ role: m.role, content: m.content })), model }),
      });
      const data = await res.json();
      if (data.error) {
        setMessages((m) => [...m, { role: "assistant", content: data.error }]);
      } else {
        const proposals: Proposal[] = (data.proposals ?? []).map((p: Omit<Proposal, "status">) => ({ ...p, status: "pending" as const }));
        setMessages((m) => [...m, { role: "assistant", content: data.reply, proposals }]);
        setSuggestions(Array.isArray(data.suggestions) ? data.suggestions.filter((s: unknown): s is string => typeof s === "string").slice(0, 3) : []);
        setTipDismissed(false);
        if (talk && data.reply) speak(data.reply);
      }
    } catch {
      setMessages((m) => [...m, { role: "assistant", content: "Network error — please try again." }]);
    } finally {
      setLoading(false);
    }
  }

  function setStatus(msgIdx: number, id: string, status: ProposalStatus) {
    setMessages((ms) =>
      ms.map((m, i) => (i === msgIdx ? { ...m, proposals: m.proposals?.map((x) => (x.id === id ? { ...x, status } : x)) } : m)),
    );
  }

  async function approve(msgIdx: number, p: Proposal) {
    try {
      const res = await fetch("/api/agent/act", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: p.action }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        toast.success(data.detail ?? "Applied");
        setStatus(msgIdx, p.id, "applied");
      } else toast.error(data.error ?? "Failed to apply");
    } catch {
      toast.error("Failed to apply");
    }
  }

  return (
    <div className="flex h-full flex-col bg-gradient-to-b from-violet-500/[0.03] to-transparent">
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-6">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center gap-5 py-20 text-center">
              <KaishaMark className="size-16 rounded-3xl [&_svg]:size-8" />
              <div className="space-y-1.5">
                <h1 className="font-heading text-2xl font-semibold tracking-tight">Hi, I&apos;m {kaishaName}</h1>
                <p className="max-w-sm text-sm text-muted-foreground">
                  Your CRM copilot. Ask about customers and risks — I answer from live data, and any changes wait for your approval.
                </p>
              </div>
              <div className="flex max-w-md flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send(s)}
                    className="rounded-full border bg-card px-3.5 py-1.5 text-xs text-muted-foreground shadow-sm transition-all hover:-translate-y-0.5 hover:border-violet-300 hover:text-foreground hover:shadow-md dark:hover:border-violet-800"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m, i) => (
              <div key={i} className={cn("flex gap-3", m.role === "user" ? "justify-end" : "justify-start")}>
                {m.role === "assistant" ? <KaishaMark className="mt-0.5 size-8" /> : null}
                <div className={cn(m.role === "user" ? "max-w-[82%]" : "max-w-[85%]")}>
                  <div
                    className={cn(
                      "px-4 py-3 text-sm",
                      m.role === "user"
                        ? "whitespace-pre-wrap rounded-2xl rounded-br-md bg-gradient-to-br from-violet-500 to-violet-600 text-white shadow-md shadow-violet-500/20"
                        : "rounded-2xl rounded-tl-md border bg-card leading-relaxed text-foreground shadow-sm",
                    )}
                  >
                    {m.role === "assistant" ? <Markdown text={m.content} /> : m.content}
                  </div>
                  {m.proposals?.length ? (
                    <div className="mt-2 space-y-2">
                      {m.proposals.map((p) => (
                        <div key={p.id} className="rounded-xl border bg-background p-3 shadow-sm">
                          <div className="flex items-start gap-2">
                            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md bg-violet-500/10 text-violet-500">
                              <RiAddLine className="size-3.5" />
                            </span>
                            <span className="flex-1 text-sm">{p.label}</span>
                          </div>
                          {p.status === "pending" ? (
                            <div className="mt-2.5 flex gap-2">
                              <Button size="sm" className="h-7 px-3 text-xs" onClick={() => approve(i, p)}>Approve</Button>
                              <Button size="sm" variant="ghost" className="h-7 px-3 text-xs" onClick={() => setStatus(i, p.id, "skipped")}>Skip</Button>
                            </div>
                          ) : (
                            <div className={cn("mt-1.5 flex items-center gap-1 text-xs", p.status === "applied" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
                              {p.status === "applied" ? (<><RiCheckLine className="size-3.5" /> Applied</>) : "Skipped"}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            ))
          )}
          {loading ? (
            <div className="flex items-center gap-3">
              <KaishaMark className="size-8" />
              <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-md border bg-card px-4 py-3 shadow-sm">
                <span className="size-2 animate-bounce rounded-full bg-violet-400 [animation-delay:-0.3s]" />
                <span className="size-2 animate-bounce rounded-full bg-violet-400 [animation-delay:-0.15s]" />
                <span className="size-2 animate-bounce rounded-full bg-violet-400" />
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="px-4 pb-5 pt-2">
        <div className="mx-auto max-w-3xl">
          {/* "Next logic" recommendation bubble — Kaisha's suggested next step(s) */}
          {messages.length > 0 && suggestions.length > 0 && !tipDismissed && !loading ? (
            <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => send(suggestions[0])}
                className="group inline-flex max-w-full items-center gap-2 rounded-full border border-violet-300/70 bg-violet-500/[0.06] py-1.5 pl-3 pr-3.5 text-left text-xs font-medium text-violet-800 shadow-sm transition-all hover:-translate-y-0.5 hover:border-violet-400 hover:bg-violet-500/10 hover:shadow-md dark:border-violet-800/70 dark:text-violet-200"
              >
                <RiSparkling2Line className="size-3.5 shrink-0 text-violet-500" />
                <span className="truncate"><span className="text-violet-500/80">Next ·</span> {suggestions[0]}</span>
                <RiArrowRightLine className="size-3.5 shrink-0 -translate-x-1 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
              </button>
              {suggestions.slice(1).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="inline-flex max-w-full items-center rounded-full border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-sm transition-all hover:-translate-y-0.5 hover:border-violet-300 hover:text-foreground hover:shadow-md dark:hover:border-violet-800"
                >
                  <span className="truncate">{s}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => setTipDismissed(true)}
                aria-label="Dismiss suggestions"
                title="Dismiss"
                className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
              >
                <RiCloseLine className="size-3.5" />
              </button>
            </div>
          ) : null}

          {/* Composer — textarea above a control bar holding model, speak, mic & send */}
          <div className="rounded-[1.6rem] border bg-card px-2 pb-2 pt-1 shadow-lg shadow-black/[0.06] ring-1 ring-black/[0.02] transition-all focus-within:border-violet-400/70 focus-within:shadow-xl focus-within:shadow-violet-500/10 dark:shadow-black/20 dark:focus-within:border-violet-700">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              rows={1}
              placeholder={listening ? "Listening…" : `Ask ${kaishaName} about a customer, risk, or action…`}
              className="max-h-40 w-full resize-none bg-transparent px-2.5 pb-1 pt-2.5 text-sm outline-none placeholder:text-muted-foreground"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
              }}
            />
            <div className="flex items-center gap-1 pl-0.5">
              {/* Model picker (in-form) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setModelMenu((o) => !o)}
                  aria-label="Choose model"
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <RiSparkling2Line className="size-3.5 text-violet-500" />
                  <span className="max-w-[8rem] truncate">{currentModel.label}</span>
                  <RiArrowDownSLine className={cn("size-3.5 transition-transform", modelMenu && "rotate-180")} />
                </button>
                {modelMenu ? (
                  <>
                    <button type="button" aria-hidden className="fixed inset-0 z-10 cursor-default" onClick={() => setModelMenu(false)} />
                    <div className="absolute bottom-full left-0 z-20 mb-1.5 w-64 overflow-hidden rounded-xl border bg-popover p-1 shadow-xl">
                      {AGENT_MODELS.map((mo) => (
                        <button
                          key={mo.id}
                          type="button"
                          onClick={() => { setModel(mo.id); setModelMenu(false); }}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted",
                            mo.id === model && "bg-muted/60",
                          )}
                        >
                          <div className="flex-1">
                            <div className="text-sm font-medium">{mo.label}</div>
                            {mo.hint ? <div className="text-[11px] text-muted-foreground">{mo.hint}</div> : null}
                          </div>
                          {mo.id === model ? <RiCheckLine className="size-4 text-violet-500" /> : null}
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}
              </div>

              {/* Speak-replies toggle (in-form) */}
              <button
                type="button"
                onClick={() => { const n = !talk; setTalk(n); if (!n) try { window.speechSynthesis?.cancel(); } catch { /* noop */ } }}
                aria-pressed={talk}
                title={talk ? "Kaisha reads replies aloud" : "Speak replies aloud"}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors",
                  talk ? "bg-violet-500/10 text-violet-700 dark:text-violet-300" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {talk ? <RiVolumeUpLine className="size-3.5" /> : <RiVolumeMuteLine className="size-3.5" />}
                <span className="hidden sm:inline">Speak</span>
              </button>

              <div className="ml-auto flex items-center gap-1">
                {/* Mic — voice input (in-form) */}
                <button
                  type="button"
                  onClick={toggleListen}
                  aria-label={listening ? "Stop listening" : "Speak your message"}
                  title={listening ? "Stop listening" : "Speak your message"}
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-xl transition-all active:scale-95",
                    listening ? "bg-red-500/10 text-red-500" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {listening ? <RiMicOffLine className="size-[18px] animate-pulse" /> : <RiMicLine className="size-[18px]" />}
                </button>
                {/* Send */}
                <button
                  type="button"
                  onClick={() => send()}
                  disabled={loading || !input.trim()}
                  aria-label="Send"
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-xl text-white transition-all",
                    "bg-gradient-to-br from-violet-500 to-violet-600 shadow-md shadow-violet-500/25",
                    "hover:from-violet-500 hover:to-violet-700 hover:shadow-lg active:scale-95",
                    "disabled:from-muted disabled:to-muted disabled:text-muted-foreground disabled:shadow-none",
                  )}
                >
                  {loading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />}
                </button>
              </div>
            </div>
          </div>
          <p className="mx-auto mt-2 text-center text-[11px] text-muted-foreground">
            Reads run instantly · writes need your approval · Enter to send, Shift+Enter for a new line
          </p>
        </div>
      </div>
    </div>
  );
}
