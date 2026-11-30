"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LoaderCircleIcon, PhoneIcon, SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CallView } from "@/lib/calls/calls";
import { CallInsights } from "./call-insights";
import { NewCallDialog } from "./new-call-dialog";
import { CallStatusBadge, formatCallDate, formatDuration } from "./shared";

const ACTIVE_STATUSES = ["initiated", "ringing", "in-progress"];
const PREVIEW_CHARS = 160;

/** Recorded + transcribed phone calls: searchable list with inline playback,
 * live status while a call is ringing/in progress, and a click-to-call dialog. */
export function CallsPanel({ initial }: { initial: CallView[] }) {
  const [calls, setCalls] = useState<CallView[]>(initial);
  const [active, setActive] = useState(() => initial.some((c) => ACTIVE_STATUSES.includes(c.status)));
  const [q, setQ] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  // Manual show/hide-transcript overrides; without one, a row auto-expands
  // when the current search matched its transcript.
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  const qRef = useRef("");
  const refresh = useCallback(async (query: string) => {
    try {
      const res = await fetch(`/api/calls?q=${encodeURIComponent(query)}`, { cache: "no-store" });
      if (!res.ok) return;
      const d = (await res.json()) as { calls?: CallView[]; active?: boolean };
      if (qRef.current !== query) return; // stale response — the search moved on
      setCalls(d.calls ?? []);
      setActive(Boolean(d.active));
    } catch {
      // transient fetch failure — keep the current list
    }
  }, []);

  // Debounced search.
  const firstRun = useRef(true);
  useEffect(() => {
    qRef.current = q;
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const t = setTimeout(() => refresh(q), 350);
    return () => clearTimeout(t);
  }, [q, refresh]);

  // Poll fast while a call is live, slower while a transcript or AI analysis
  // is still cooking (aiStatus flips none→pending→done after transcription).
  const anyPending = calls.some((c) => c.transcriptStatus === "pending" || c.aiStatus === "pending");
  useEffect(() => {
    if (!active && !anyPending) return;
    const id = setInterval(() => refresh(qRef.current), active ? 5_000 : 15_000);
    return () => clearInterval(id);
  }, [active, anyPending, refresh]);

  // Replace one row in place (fresh CallView from analyze / a created task) so
  // user-driven updates stick even when polling isn't running.
  const updateCall = useCallback((next: CallView) => {
    setCalls((prev) => prev.map((c) => (c.id === next.id ? next : c)));
  }, []);

  const qNorm = q.trim().toLowerCase();
  const isExpanded = (c: CallView) =>
    expanded[c.id] ?? (qNorm.length > 0 && (c.transcript ?? "").toLowerCase().includes(qNorm));

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <div className="relative flex-1">
          <SearchIcon className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search transcripts, names, numbers…"
            className="pl-8"
          />
        </div>
        <Button size="sm" onClick={() => setDialogOpen(true)}>
          <PhoneIcon className="size-4" /> New call
        </Button>
      </div>

      {calls.length === 0 ? (
        <div className="rounded-xl border bg-card p-6">
          <p className="text-sm text-muted-foreground">{q.trim() ? "No calls match your search." : "No calls yet."}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Call a client and the recording is transcribed to searchable text a couple of minutes after you hang up.
            Your phone rings first, then we dial the client.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border/60 rounded-xl border bg-card">
          {calls.map((c) => (
            <CallRowView
              key={c.id}
              c={c}
              expanded={isExpanded(c)}
              onToggle={() => setExpanded((prev) => ({ ...prev, [c.id]: !isExpanded(c) }))}
              onUpdate={updateCall}
            />
          ))}
        </div>
      )}

      {dialogOpen ? (
        <NewCallDialog
          onClose={() => setDialogOpen(false)}
          onPlaced={() => {
            setActive(true); // start fast polling immediately; refresh confirms
            refresh(qRef.current);
          }}
        />
      ) : null}
    </div>
  );
}

function CallRowView({
  c,
  expanded,
  onToggle,
  onUpdate,
}: {
  c: CallView;
  expanded: boolean;
  onToggle: () => void;
  onUpdate: (next: CallView) => void;
}) {
  const name = c.customerName;
  const transcript = c.transcript ?? "";
  const needsToggle = transcript.length > PREVIEW_CHARS;

  return (
    <div className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {name && c.customerKey ? (
          <Link
            href={`/contacts/${encodeURIComponent(c.customerKey)}`}
            className="text-sm font-medium hover:underline"
          >
            {name}
          </Link>
        ) : (
          <span className="text-sm font-medium">{name ?? c.clientNumber}</span>
        )}
        {name ? <span className="text-xs text-muted-foreground">{c.clientNumber}</span> : null}
        <CallStatusBadge status={c.status} />
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
          {c.durationSec ? `${formatDuration(c.durationSec)} · ` : ""}
          {formatCallDate(c.createdAt)}
        </span>
      </div>

      {c.status === "failed" && c.error ? <p className="mt-1 text-xs text-destructive">{c.error}</p> : null}

      {c.recordingSid ? (
        <audio controls preload="none" className="mt-2 h-8 w-full max-w-xs" src={`/api/calls/${c.id}/recording`} />
      ) : null}

      {c.transcriptStatus === "pending" ? (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <LoaderCircleIcon className="size-3.5 animate-spin" /> Transcribing…
        </p>
      ) : c.transcriptStatus === "failed" ? (
        <p className="mt-2 text-xs text-muted-foreground">Transcript unavailable</p>
      ) : c.transcriptStatus === "done" && transcript ? (
        <div className="mt-2">
          {expanded ? (
            <p className="whitespace-pre-wrap text-sm">{transcript}</p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {transcript.slice(0, PREVIEW_CHARS)}
              {needsToggle ? "…" : ""}
            </p>
          )}
          {needsToggle || expanded ? (
            <button
              type="button"
              onClick={onToggle}
              className="mt-1 rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {expanded ? "Hide transcript" : "Show transcript"}
            </button>
          ) : null}
        </div>
      ) : null}

      {c.transcriptStatus === "done" ? <CallInsights call={c} onUpdate={onUpdate} /> : null}
    </div>
  );
}
