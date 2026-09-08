"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RiEyeLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { renderTemplate } from "@/lib/messaging/templates";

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
      city: "Manchester", country: "United Kingdom", product: "Prodermis Serum",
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

/** Inbox-style email preview (from + subject + body iframe) or an SMS bubble. */
export function MessagePreview({
  emailChannel,
  subject,
  body,
  fromName,
  previewVars,
  previewDark,
  previewWidth = "desktop",
}: {
  emailChannel: boolean;
  subject: string;
  body: string;
  fromName: string;
  previewVars: Record<string, string>;
  previewDark: boolean;
  previewWidth?: PreviewWidth;
}) {
  if (!emailChannel) {
    return (
      <div className="rounded-lg border bg-muted/20 p-4">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-bl-sm bg-emerald-600 px-3.5 py-2 text-sm text-white shadow-sm">
          {renderTemplate(body, previewVars)}
        </div>
      </div>
    );
  }
  const mobile = previewWidth === "mobile";
  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border transition-[max-width]",
        previewDark ? "bg-neutral-900" : "",
        mobile ? "mx-auto max-w-[390px]" : "",
      )}
    >
      {/* Inbox row — how it lands in a mailbox, tokens filled */}
      <div className={cn("border-b px-3 py-2", previewDark ? "border-neutral-800 bg-neutral-900" : "bg-muted/40")}>
        <div className={cn("text-xs font-semibold", previewDark ? "text-neutral-100" : "text-foreground")}>{fromName}</div>
        <div className={cn("truncate text-sm font-medium", previewDark ? "text-neutral-200" : "text-foreground")}>
          {renderTemplate(subject, previewVars) || "(no subject)"}
        </div>
        <div className={cn("truncate text-xs", previewDark ? "text-neutral-400" : "text-muted-foreground")}>
          {toPreviewText(renderTemplate(body, previewVars)).slice(0, 120) || "—"}
        </div>
      </div>
      <iframe
        title="Email preview"
        sandbox=""
        srcDoc={
          previewDark
            ? `<div style="background:#171717;color:#e5e5e5;padding:8px;min-height:100%">${renderTemplate(body, previewVars)}</div>`
            : renderTemplate(body, previewVars)
        }
        className={cn("w-full", mobile ? "h-[480px]" : "h-80", previewDark ? "bg-neutral-900" : "bg-white")}
      />
    </div>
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
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="a real contact…"
        className="w-36 rounded-md border bg-background px-2 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {open && q.trim().length >= 2 && results.length > 0 ? (
        <ul className="absolute z-20 mt-1 max-h-56 w-64 overflow-auto rounded-md border bg-popover p-1 shadow-md">
          {results.map((r) => (
            <li key={r.customerKey}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
                className="flex w-full flex-col rounded px-2 py-1 text-left hover:bg-accent"
              >
                <span className="truncate text-xs font-medium">{r.name}</span>
                {r.email ? <span className="truncate text-[11px] text-muted-foreground">{r.email}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Persona picker + light/dark + desktop/mobile toggles for the live preview.
 * Dark and width toggles only render for email (SMS bubbles have no chrome). */
export function PreviewControls({ state, email }: { state: PreviewState; email: boolean }) {
  const { sampleIdx, setSampleIdx, previewDark, setPreviewDark, previewWidth, setPreviewWidth, realContact, setRealContact } = state;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        <RiEyeLine className="size-3.5" /> Preview as
      </span>
      {realContact ? (
        <span className="inline-flex items-center gap-1.5 rounded-md border bg-primary/5 px-2 py-1 font-medium">
          {realContact.label}
          <button type="button" onClick={() => setRealContact(null)} className="text-muted-foreground hover:text-foreground" aria-label="Clear real contact">
            ✕
          </button>
        </span>
      ) : (
        <select
          value={sampleIdx}
          onChange={(e) => setSampleIdx(Number(e.target.value))}
          className="rounded-md border bg-background px-2 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {SAMPLES.map((s, i) => (
            <option key={s.label} value={i}>
              {s.label}
            </option>
          ))}
        </select>
      )}
      <RealContactSearch onPick={setRealContact} />
      {email ? (
        <div className="ml-auto flex items-center gap-1.5">
          <div className="inline-flex overflow-hidden rounded-md border">
            {(["Desktop", "Mobile"] as const).map((mode) => {
              const w: PreviewWidth = mode === "Mobile" ? "mobile" : "desktop";
              const on = previewWidth === w;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPreviewWidth(w)}
                  className={cn("px-2 py-1 font-medium transition-colors", on ? "bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted/60")}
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
                  className={cn("px-2 py-1 font-medium transition-colors", on ? "bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted/60")}
                >
                  {mode}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
