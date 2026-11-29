"use client";

import { useState } from "react";
import { toast } from "sonner";
import { FlaskConicalIcon, LoaderCircleIcon, SearchIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/modal";
import { RichText } from "@/components/ui/rich-text";
import type { SimResult, SimTraceEntry } from "@/lib/automation/simulate";
import { cn } from "@/lib/utils";

interface ContactHit {
  key: string;
  label: string;
  sub: string | null;
}

const OUTCOME_STYLE: Record<SimTraceEntry["outcome"], { dot: string; label: string }> = {
  would_send: { dot: "bg-emerald-500", label: "Would send" },
  would_skip: { dot: "bg-muted-foreground", label: "Would skip" },
  would_await_approval: { dot: "bg-amber-500", label: "Awaits approval" },
  would_tag: { dot: "bg-sky-500", label: "Would tag" },
  would_task: { dot: "bg-sky-500", label: "Would create task" },
  waited: { dot: "bg-violet-500", label: "Waits" },
  condition: { dot: "bg-primary", label: "Condition" },
  branched: { dot: "bg-primary", label: "Split" },
  goal_exit: { dot: "bg-emerald-600", label: "Goal met — exits" },
  completed: { dot: "bg-foreground", label: "Completed" },
};

/** Dry-run one contact through the automation and show the step-by-step trace.
 * Nothing is sent or written — every effect is simulated. */
export function TestRunDialog({ automationId, open, onClose }: { automationId: number; open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [chosen, setChosen] = useState<ContactHit | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SimResult | null>(null);

  async function search(term: string) {
    setQ(term);
    setChosen(null);
    setResult(null);
    if (term.trim().length < 2) {
      setHits([]);
      return;
    }
    try {
      const res = await fetch(`/api/search?scope=contacts&q=${encodeURIComponent(term.trim())}`);
      const d = (await res.json()) as { groups: { type: string; items: { label: string; sub: string | null; href: string }[] }[] };
      const contacts = d.groups.find((g) => g.type === "contact")?.items ?? [];
      setHits(
        contacts.map((i) => ({
          // The search href is /contacts/<encoded key>; decode it back to the key.
          key: decodeURIComponent(i.href.replace(/^\/contacts\//, "")),
          label: i.label,
          sub: i.sub,
        })),
      );
    } catch {
      setHits([]);
    }
  }

  async function run(contact: ContactHit) {
    setChosen(contact);
    setHits([]);
    setRunning(true);
    setResult(null);
    try {
      const res = await fetch(`/api/automations/${automationId}/test-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerKey: contact.key }),
      });
      const d = (await res.json()) as SimResult & { error?: string };
      if (!res.ok) throw new Error((d as { error?: string }).error ?? "Test run failed");
      setResult(d);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Test run failed");
    } finally {
      setRunning(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} size="lg">
      <ModalHeader title="Test run" onClose={onClose} />
      <ModalBody className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Walk a real contact through this automation. Conditions, splits and the goal evaluate against live data, and
          message bodies render with the contact&apos;s details — but <strong>nothing is sent, tagged or scheduled</strong>.
        </p>

        <div className="relative">
          <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => search(e.target.value)} placeholder="Search a contact by name or email…" className="pl-8" />
          {hits.length > 0 ? (
            <div className="absolute z-10 mt-1 max-h-56 w-full overflow-y-auto rounded-md border bg-popover shadow-md">
              {hits.map((h) => (
                <button
                  key={h.key}
                  type="button"
                  onClick={() => run(h)}
                  className="flex w-full flex-col items-start px-3 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="font-medium">{h.label}</span>
                  {h.sub ? <span className="text-xs text-muted-foreground">{h.sub}</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {chosen ? (
          <div className="text-sm">
            Testing with <span className="font-medium">{chosen.label}</span>
            {chosen.sub ? <span className="text-muted-foreground"> ({chosen.sub})</span> : null}
          </div>
        ) : null}

        {running ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircleIcon className="size-4 animate-spin" /> Running…
          </div>
        ) : null}

        {result ? (
          <ol className="relative space-y-2 border-l pl-5">
            {result.trace.map((t, i) => {
              const style = OUTCOME_STYLE[t.outcome];
              return (
                <li key={i} className="relative">
                  <span className={cn("absolute -left-[23px] top-1.5 size-2.5 rounded-full ring-4 ring-background", style.dot)} />
                  <div className="rounded-xl border bg-card p-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <FlaskConicalIcon className="size-3.5 text-muted-foreground" />
                      <span className="font-medium">{t.label}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{style.label}</span>
                      {t.branch ? <span className="text-xs font-semibold text-primary">branch {t.branch}</span> : null}
                    </div>
                    {t.detail ? <p className="mt-1 text-xs text-muted-foreground">{t.detail}</p> : null}
                    {t.renderedSubject ? <p className="mt-1 text-xs"><span className="text-muted-foreground">Subject: </span>{t.renderedSubject}</p> : null}
                    {t.renderedBody ? (
                      // Sanitize the rendered body: personalization vars (name/company…)
                      // come from customer-controlled billing data, so a raw
                      // dangerouslySetInnerHTML here is a stored-XSS sink. RichText strips
                      // scripts/handlers/<img> before injecting.
                      <RichText
                        html={t.renderedBody}
                        className="mt-1 max-h-32 overflow-y-auto rounded border bg-muted/30 p-2 text-xs [&_*]:!text-xs"
                      />
                    ) : null}
                  </div>
                </li>
              );
            })}
            {result.finished === "cap_reached" ? (
              <li className="text-xs text-amber-600 dark:text-amber-400">Stopped after 50 steps (possible loop).</li>
            ) : null}
            {result.trace.length === 0 ? <li className="text-sm text-muted-foreground">This automation has no steps yet.</li> : null}
          </ol>
        ) : null}
      </ModalBody>
    </Modal>
  );
}
