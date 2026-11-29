"use client";

import { useRef, useState } from "react";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Textarea } from "@/components/ui/textarea";

interface Teammate {
  id: number;
  name: string | null;
  email: string;
}

/** A textarea with @-mention autocomplete over CRM users. Typing "@" opens a
 * teammate picker; selecting inserts "@Full Name " into the text. The server
 * parses mentions out of the saved note and notifies those users (bell + staff
 * push), so this component only needs to produce clean "@Name" text — no
 * markup, no hidden state to submit. Plain React on purpose (no base-ui). */
export function MentionTextarea({
  value,
  onChange,
  placeholder,
  rows = 5,
  className,
  autoFocus,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
  className?: string;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fetching = useRef(false); // event-handler-only guard (never read in render)
  const [users, setUsers] = useState<Teammate[] | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tokenStart, setTokenStart] = useState(0);
  const [hi, setHi] = useState(0);

  async function ensureUsers() {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const res = await fetch("/api/users/mentionable", { cache: "no-store" });
      const d = (await res.json().catch(() => ({}))) as { users?: Teammate[] };
      setUsers(d.users ?? []);
    } catch {
      setUsers([]);
    }
  }

  /** Detect an in-progress "@token" ending at the caret. */
  function scan(next: string, caret: number) {
    const before = next.slice(0, caret);
    const m = before.match(/(^|\s)@([\p{L}\p{N}._'-]{0,30})$/u);
    if (m) {
      setTokenStart(caret - m[2].length - 1); // position of the "@"
      setQuery(m[2]);
      setHi(0);
      setOpen(true);
      void ensureUsers();
    } else {
      setOpen(false);
    }
  }

  const matches = open
    ? (users ?? [])
        .filter((u) => {
          const q = query.toLowerCase();
          if (!q) return true;
          return (u.name ?? "").toLowerCase().includes(q) || u.email.toLowerCase().startsWith(q);
        })
        .slice(0, 6)
    : [];

  function pick(u: Teammate) {
    const el = ref.current;
    const caret = el?.selectionStart ?? value.length;
    const display = (u.name ?? "").trim() || u.email.split("@")[0];
    const next = `${value.slice(0, tokenStart)}@${display} ${value.slice(caret)}`;
    onChange(next);
    setOpen(false);
    requestAnimationFrame(() => {
      const pos = tokenStart + display.length + 2;
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  }

  return (
    <div className="relative">
      <Textarea
        ref={ref}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          scan(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
        onKeyDown={(e) => {
          if (!open || matches.length === 0) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setHi((h) => (h + 1) % matches.length);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHi((h) => (h - 1 + matches.length) % matches.length);
          } else if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            pick(matches[hi]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder}
        rows={rows}
        className={cn("min-h-28", className)}
        autoFocus={autoFocus}
      />
      {open && matches.length > 0 ? (
        <div className="absolute left-2 right-2 top-full z-50 -mt-1 max-h-56 overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg">
          {matches.map((u, i) => (
            <button
              key={u.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault(); // fire before the textarea's blur
                pick(u);
              }}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                i === hi ? "bg-accent" : "hover:bg-accent",
              )}
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-2xs font-medium text-muted-foreground">
                {initials(u.name ?? u.email)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{u.name || u.email}</span>
                {u.name ? <span className="block truncate text-xs text-muted-foreground">{u.email}</span> : null}
              </span>
            </button>
          ))}
          <div className="px-2 py-1 text-2xs text-muted-foreground">Mentioned teammates get notified</div>
        </div>
      ) : null}
    </div>
  );
}
