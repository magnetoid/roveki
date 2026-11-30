"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BugIcon, CircleAlertIcon, LightbulbIcon, LoaderCircleIcon, TriangleAlertIcon, UserIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import type { FeedbackContext } from "@/lib/feedback/types";
import { cn } from "@/lib/utils";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export interface FeedbackItem {
  id: number;
  type: string;
  priority: string;
  body: string;
  page: string | null;
  userAgent: string | null;
  logs: string | null;
  screenshot: string | null;
  context: FeedbackContext | null;
  status: string;
  adminNote: string | null;
  createdAt: string | Date | null;
  reporter: string | null;
  reporterEmail: string | null;
}

const TYPE_META: Record<string, { label: string; Icon: typeof BugIcon; cls: string }> = {
  bug: { label: "Bug", Icon: BugIcon, cls: "bg-rose-500/10 text-rose-700 dark:text-rose-400" },
  issue: { label: "Issue", Icon: CircleAlertIcon, cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  recommendation: { label: "Recommendation", Icon: LightbulbIcon, cls: "bg-sky-500/10 text-sky-700 dark:text-sky-400" },
};

// Only high/urgent get a visible pill — normal/low stay uncluttered.
const PRIORITY_META: Record<string, { label: string; cls: string }> = {
  urgent: { label: "Urgent", cls: "bg-red-500/15 text-red-700 dark:text-red-400" },
  high: { label: "High", cls: "bg-orange-500/15 text-orange-700 dark:text-orange-400" },
};

const STATUSES = [
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In progress" },
  { value: "done", label: "Done" },
  { value: "dismissed", label: "Dismissed" },
];

/** The auto-captured environment — the reproduction context an admin needs. */
function FeedbackContextView({ context, userAgent }: { context: FeedbackContext; userAgent: string | null }) {
  const rows: { label: string; value: ReactNode }[] = [];
  if (context.url)
    rows.push({
      label: "URL",
      value: (
        <a href={context.url} target="_blank" rel="noreferrer" className="break-all text-primary hover:underline">
          {context.url}
        </a>
      ),
    });
  if (context.appVersion) rows.push({ label: "Build", value: <span className="font-mono">{context.appVersion}</span> });
  if (context.viewport)
    rows.push({
      label: "Viewport",
      value: `${context.viewport.w}×${context.viewport.h}${context.dpr ? ` @${context.dpr}×` : ""}${context.theme ? ` · ${context.theme}` : ""}`,
    });
  if (context.platform || context.language)
    rows.push({ label: "Platform", value: [context.platform, context.language].filter(Boolean).join(" · ") });
  if (context.timezone) rows.push({ label: "Timezone", value: context.timezone });
  if (context.role) rows.push({ label: "Role", value: <span className="capitalize">{context.role}</span> });
  if (context.online === false) rows.push({ label: "Network", value: "offline at report time" });
  if (context.referrer) rows.push({ label: "Referrer", value: <span className="break-all text-muted-foreground">{context.referrer}</span> });
  if (userAgent) rows.push({ label: "Agent", value: <span className="break-all text-muted-foreground">{userAgent}</span> });

  return (
    <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1 rounded-md border bg-muted/30 p-2.5 text-xs">
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="text-muted-foreground">{r.label}</dt>
          <dd className="min-w-0">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function FeedbackPanel({ initialItems }: { initialItems: FeedbackItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("active"); // open + in-progress
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [q, setQ] = useState("");
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [savingNote, setSavingNote] = useState<number | null>(null);

  async function saveNote(id: number) {
    setSavingNote(id);
    try {
      const res = await fetch(`/api/feedback/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminNote: notes[id] ?? "" }),
      });
      if (!res.ok) throw new Error("Save failed");
      toast.success("Note saved");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSavingNote(null);
    }
  }

  async function setStatus(id: number, status: string) {
    setBusy(id);
    try {
      const res = await fetch(`/api/feedback/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("Update failed");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(null);
    }
  }

  if (initialItems.length === 0) {
    return <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">No feedback yet — reports from the avatar menu land here.</p>;
  }

  const counts = {
    open: initialItems.filter((f) => f.status === "open").length,
    in_progress: initialItems.filter((f) => f.status === "in_progress").length,
    done: initialItems.filter((f) => f.status === "done").length,
    dismissed: initialItems.filter((f) => f.status === "dismissed").length,
  };
  const needle = q.trim().toLowerCase();
  const visible = initialItems.filter((f) => {
    if (statusFilter === "active") {
      if (f.status === "done" || f.status === "dismissed") return false;
    } else if (statusFilter && f.status !== statusFilter) return false;
    if (typeFilter && f.type !== typeFilter) return false;
    if (needle && !`${f.body} ${f.reporter ?? ""} ${f.reporterEmail ?? ""} ${f.page ?? ""}`.toLowerCase().includes(needle)) return false;
    return true;
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
        <span className="text-xs text-muted-foreground">
          <strong className="text-foreground">{counts.open}</strong> open · {counts.in_progress} in progress · {counts.done} done · {counts.dismissed} dismissed
        </span>
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search text, reporter, page…"
          className="ml-auto h-8.5 w-48"
        />
        <NativeSelect size="sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
          <NativeSelectOption value="active">Open + in progress</NativeSelectOption>
          <NativeSelectOption value="">All statuses</NativeSelectOption>
          {STATUSES.map((s) => (
            <NativeSelectOption key={s.value} value={s.value}>
              {s.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect size="sm" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Filter by type">
          <NativeSelectOption value="">All types</NativeSelectOption>
          <NativeSelectOption value="bug">Bug</NativeSelectOption>
          <NativeSelectOption value="issue">Issue</NativeSelectOption>
          <NativeSelectOption value="recommendation">Recommendation</NativeSelectOption>
        </NativeSelect>
      </div>
      {visible.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">No feedback matches these filters.</p>
      ) : null}
      {visible.map((f) => {
        const meta = TYPE_META[f.type] ?? TYPE_META.issue;
        const prio = PRIORITY_META[f.priority];
        const isOpen = expanded === f.id;
        return (
          <div key={f.id} className={cn("rounded-xl border bg-card p-4", f.status === "done" && "opacity-70")}>
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", meta.cls)}>
                <meta.Icon className="size-3" /> {meta.label}
              </span>
              {prio ? (
                <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", prio.cls)}>
                  <TriangleAlertIcon className="size-3" /> {prio.label}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <UserIcon className="size-3" /> {f.reporter || f.reporterEmail || "Unknown"}
              </span>
              {f.page ? <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{f.page}</span> : null}
              <span suppressHydrationWarning className="text-xs text-muted-foreground">{formatDateTime(f.createdAt)}</span>
              <NativeSelect
                size="sm"
                value={f.status}
                disabled={busy === f.id}
                onChange={(e) => setStatus(f.id, e.target.value)}
                className="ml-auto"
              >
                {STATUSES.map((s) => (
                  <NativeSelectOption key={s.value} value={s.value}>
                    {s.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm">{f.body}</p>
            {(f.logs || f.screenshot || f.userAgent || f.context) && (
              <button
                type="button"
                onClick={() => setExpanded(isOpen ? null : f.id)}
                className="mt-2 rounded-sm text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {isOpen
                  ? "Hide details"
                  : `Details${f.context ? " · context" : ""}${f.screenshot ? " · screenshot" : ""}${f.logs ? " · logs" : ""}`}
              </button>
            )}
            {isOpen ? (
              <div className="mt-2 space-y-3">
                {f.context ? <FeedbackContextView context={f.context} userAgent={f.userAgent} /> : null}
                {f.screenshot ? (
                  /* eslint-disable-next-line @next/next/no-img-element -- data-URL screenshot */
                  <img src={f.screenshot} alt="Reporter's screenshot" className="max-h-[28rem] w-auto rounded-md border" />
                ) : null}
                {f.logs ? (
                  <pre className="max-h-64 overflow-auto rounded-md border bg-muted/40 p-2 text-xs leading-relaxed">{f.logs}</pre>
                ) : null}
                {!f.context && f.userAgent ? <p className="text-xs text-muted-foreground">{f.userAgent}</p> : null}
              </div>
            ) : null}
            <div className="mt-3 border-t pt-3">
              <Label htmlFor={`admin-note-${f.id}`} className="text-xs text-muted-foreground">Admin note</Label>
              <Textarea
                id={`admin-note-${f.id}`}
                value={notes[f.id] ?? f.adminNote ?? ""}
                onChange={(e) => setNotes((n) => ({ ...n, [f.id]: e.target.value }))}
                rows={2}
                placeholder="What did you do or decide? Sent to the reporter when you mark it Done or Dismissed."
                className="mt-1 min-h-16 resize-y"
              />
              <div className="mt-1.5">
                <Button size="xs" variant="outline" onClick={() => saveNote(f.id)} disabled={savingNote === f.id}>
                  {savingNote === f.id ? <LoaderCircleIcon className="size-3 animate-spin" /> : null} Save note
                </Button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
