"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { EyeIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { renderTemplate } from "@/lib/messaging/templates";
import { TONE_TEXT, TONE_TINT } from "@/components/briefing/tone";

/**
 * Live message preview shared by the Content and Review steps (and only by
 * them — one implementation so the two can never drift apart). Email renders
 * as an inbox row + sandboxed iframe; SMS/WhatsApp as a chat bubble. Tokens
 * are resolved with a sample persona or a real contact's send-time vars.
 */

/** Sample recipients so the preview shows the message the way a real person
 * receives it — tokens filled, not raw {first_name}. */
export const SAMPLES: { label: string; vars: Record<string, string> }[] = [
  {
    label: "Sarah · The Skin Clinic",
    vars: {
      name: "Sarah", first_name: "Sarah", last_name: "Doyle", full_name: "Sarah Doyle",
      company: "The Skin Clinic", clinic: "The Skin Clinic", email: "sarah@theskinclinic.co",
      city: "Manchester", country: "United Kingdom", product: "Roveki Serum",
    },
  },
  {
    label: "James · Aesthetics Ltd",
    vars: {
      name: "James", first_name: "James", last_name: "Okafor", full_name: "James Okafor",
      company: "Aesthetics Ltd", clinic: "Aesthetics Ltd", email: "james@aesthetics.co.uk",
      city: "Leeds", country: "United Kingdom", product: "Renewal Cream",
    },
  },
];

export type RealContact = { label: string; vars: Record<string, string> };
export type PreviewWidth = "desktop" | "mobile";

/** All preview knobs in one bag — the orchestrator owns the state, the
 * Content and Review steps just thread this through. */
export interface PreviewState {
  sampleIdx: number;
  setSampleIdx: (i: number) => void;
  previewDark: boolean;
  setPreviewDark: (v: boolean) => void;
  previewWidth: PreviewWidth;
  setPreviewWidth: (w: PreviewWidth) => void;
  realContact: RealContact | null;
  setRealContact: (c: RealContact | null) => void;
}

/** Plain-text preview of an HTML body (strip tags, collapse whitespace). */
function toPreviewText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** What the preview says happens to this message on the way out — the
 * unsubscribe/tracking line, and the amber version of it when there is no
 * public URL. Composed by lib/campaigns/send-plan.ts, never here. */
export interface PreviewFooterNote {
  text: string;
  warn?: boolean;
}

/** Inbox-style email preview (from + subject + body iframe) or an SMS bubble.
 * `size="rail"` is the 340px column variant: the same card, shorter viewport. */
export function MessagePreview({
  emailChannel,
  subject,
  body,
  fromName,
  previewVars,
  previewDark,
  previewWidth = "desktop",
  size = "full",
  footerNote,
}: {
  emailChannel: boolean;
  subject: string;
  body: string;
  fromName: string;
  previewVars: Record<string, string>;
  previewDark: boolean;
  previewWidth?: PreviewWidth;
  size?: "full" | "rail";
  footerNote?: PreviewFooterNote;
}) {
  if (!emailChannel) {
    return (
      <div className="rounded-xl border bg-muted/20 p-4">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-bl-sm bg-emerald-600 px-3.5 py-2 text-sm text-white shadow-sm">
          {renderTemplate(body, previewVars)}
        </div>
        {footerNote ? <FooterNote note={footerNote} /> : null}
      </div>
    );
  }
  const mobile = previewWidth === "mobile";
  const rail = size === "rail";
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border bg-card transition-[max-width]",
        previewDark ? "bg-neutral-900" : "",
        mobile ? "mx-auto max-w-[390px]" : "",
      )}
    >
      {/* Inbox row — how it lands in a mailbox, tokens filled */}
      <div className={cn("border-b px-3 py-[11px]", previewDark ? "border-neutral-800 bg-neutral-900" : "bg-muted/40")}>
        {/* "From" stays muted and the name black: the sender is the line, the
            word is only the grammar holding it. */}
        <div className={cn("text-xs", previewDark ? "text-neutral-400" : "text-muted-foreground")}>
          From <span className={cn("font-semibold", previewDark ? "text-neutral-100" : "text-foreground")}>{fromName}</span>
        </div>
        <div
          className={cn(
            "mt-[3px] truncate font-semibold",
            rail ? "text-sm" : "text-sm",
            previewDark ? "text-neutral-200" : "text-foreground",
          )}
        >
          {renderTemplate(subject, previewVars) || "(no subject)"}
        </div>
        {rail ? null : (
          <div className={cn("truncate text-xs", previewDark ? "text-neutral-400" : "text-muted-foreground")}>
            {toPreviewText(renderTemplate(body, previewVars)).slice(0, 120) || "—"}
          </div>
        )}
      </div>
      <iframe
        title="Email preview"
        sandbox=""
        srcDoc={
          previewDark
            ? `<div style="background:#171717;color:#e5e5e5;padding:8px;min-height:100%">${renderTemplate(body, previewVars)}</div>`
            : renderTemplate(body, previewVars)
        }
        className={cn("w-full", mobile ? "h-[480px]" : rail ? "h-64" : "h-80", previewDark ? "bg-neutral-900" : "bg-white")}
      />
      {footerNote ? <FooterNote note={footerNote} /> : null}
    </div>
  );
}

/** The line under the preview saying what the send pipeline adds — or, when
 * there is no public URL, what it will be unable to add. */
function FooterNote({ note }: { note: PreviewFooterNote }) {
  return (
    <p
      className={cn(
        "border-t px-3 py-2 text-2xs leading-[1.45]",
        note.warn ? cn("font-medium", TONE_TEXT.warn, TONE_TINT.warn) : "text-muted-foreground",
      )}
    >
      {note.text}
    </p>
  );
}

/** Type-ahead over real contacts; on pick, fetch that contact's send-time
 * personalization vars so the preview shows their actual data. */
function RealContactSearch({ onPick }: { onPick: (c: RealContact) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ customerKey: string; name: string; email: string | null }[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const query = q.trim();
    let cancelled = false;
    const t = setTimeout(() => {
      fetch(`/api/customers/search?q=${encodeURIComponent(query)}`)
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((d: { results?: { customerKey: string; name: string; email: string | null }[] }) => {
          if (!cancelled) setResults(d.results ?? []);
        })
        .catch(() => {});
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  async function pick(r: { customerKey: string; name: string }) {
    setOpen(false);
    setQ("");
    try {
      const res = await fetch(`/api/campaigns/preview-vars?customerKey=${encodeURIComponent(r.customerKey)}`);
      const d = (await res.json().catch(() => ({}))) as { vars?: Record<string, string>; error?: string };
      if (res.ok && d.vars) onPick({ label: r.name || r.customerKey, vars: d.vars });
      else toast.error(d.error ?? "Couldn't load contact");
    } catch {
      toast.error("Couldn't load contact");
    }
  }

  return (
    <div className="relative">
      <Input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="a real contact…"
        className="h-8.5 w-36 text-xs"
      />
      {open && q.trim().length >= 2 && results.length > 0 ? (
        <ul className="absolute z-20 mt-1 max-h-56 w-64 overflow-auto rounded-md border bg-popover p-1 shadow-md">
          {results.map((r) => (
            <li key={r.customerKey}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
                className="flex w-full flex-col rounded px-2 py-1 text-left outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="truncate text-xs font-medium">{r.name}</span>
                {r.email ? <span className="truncate text-xs text-muted-foreground">{r.email}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Who the preview is rendered AS: a sample persona or a real contact's
 * send-time vars. Email also gets the width/theme toggles inline — except in
 * `compact`, where they move to their own row (see PreviewToggles). */
export function PreviewControls({
  state,
  email,
  compact = false,
}: {
  state: PreviewState;
  email: boolean;
  /** Rail variant: the persona picker alone, on one 11.5px line. The width and
   *  theme toggles move to their own row under the card (PreviewToggles) — at
   *  340px all three on one line wrap into three. */
  compact?: boolean;
}) {
  const { sampleIdx, setSampleIdx, realContact, setRealContact } = state;
  return (
    <div className={cn("flex flex-wrap items-center gap-2", compact ? "text-xs" : "text-xs")}>
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        {compact ? "as" : <><EyeIcon className="size-3.5" /> Preview as</>}
      </span>
      {realContact ? (
        <span className="inline-flex items-center gap-1.5 rounded-md border bg-primary/5 px-2 py-1 font-medium">
          {realContact.label}
          <Button type="button" variant="ghost" size="icon-xs" onClick={() => setRealContact(null)} className="size-5 text-muted-foreground hover:text-foreground" aria-label="Clear real contact">
            ✕
          </Button>
        </span>
      ) : (
        <NativeSelect
          size="sm"
          value={sampleIdx}
          onChange={(e) => setSampleIdx(Number(e.target.value))}
          aria-label="Preview as"
          className={compact ? "max-w-[170px]" : undefined}
        >
          {SAMPLES.map((s, i) => (
            <NativeSelectOption key={s.label} value={i}>
              {s.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
      <RealContactSearch onPick={setRealContact} />
      {email && !compact ? <PreviewToggles state={state} className="ml-auto" /> : null}
    </div>
  );
}

/**
 * Desktop/mobile + light/dark, on their own row. Email-only — an SMS bubble has
 * no chrome to theme. Split out of PreviewControls when the preview moved into
 * the 340px rail: the mockup's rail showed only the persona picker, but a dark
 * and a mobile email preview are the two checks people actually make before
 * sending, so they moved rather than disappeared.
 */
export function PreviewToggles({ state, className }: { state: PreviewState; className?: string }) {
  const { previewDark, setPreviewDark, previewWidth, setPreviewWidth } = state;
  return (
    <div className={cn("flex items-center gap-1.5 text-xs", className)}>
      <div className="inline-flex overflow-hidden rounded-md border">
        {(["Desktop", "Mobile"] as const).map((mode) => {
          const w: PreviewWidth = mode === "Mobile" ? "mobile" : "desktop";
          const on = previewWidth === w;
          return (
            <button
              key={mode}
              type="button"
              onClick={() => setPreviewWidth(w)}
              className={cn("px-2 py-1 font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50", on ? "bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted/60")}
            >
              {mode}
            </button>
          );
        })}
      </div>
      <div className="inline-flex overflow-hidden rounded-md border">
        {(["Light", "Dark"] as const).map((mode) => {
          const dark = mode === "Dark";
          const on = previewDark === dark;
          return (
            <button
              key={mode}
              type="button"
              onClick={() => setPreviewDark(dark)}
              className={cn("px-2 py-1 font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50", on ? "bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted/60")}
            >
              {mode}
            </button>
          );
        })}
      </div>
    </div>
  );
}
