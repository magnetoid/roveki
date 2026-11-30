"use client";

/**
 * The cells that are more than a value: the ones that fetch, mutate, or decide
 * how to phrase themselves, plus the small shared bits every column reads.
 * Plain value cells stay inline in the registry beside their header.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CheckIcon, ChevronDownIcon, CopyIcon, PhoneIcon, WorkflowIcon } from "lucide-react";
import { StatusDot } from "@/components/briefing/chips";
import { TONE_TEXT, type Tone } from "@/components/briefing/tone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toNumber } from "@/lib/format";
import { DEAL_STAGES, dealStageLabel, dealStageBadgeClass, dealStageDotClass } from "@/lib/crm/constants";
import type { CustomerListRow, OpenDeal } from "@/lib/analytics/queries";

export const HEALTH_DOT: Record<string, string> = {
  VIP: "bg-violet-500",
  Healthy: "bg-emerald-500",
  "Needs attention": "bg-amber-500",
  "At risk": "bg-rose-500",
  Churned: "bg-zinc-400",
};

/**
 * How a row names itself.
 *
 * On a B2B store the CLINIC is the account — "Aurora Skin Clinic" is what a rep
 * recognises and what every other screen calls it — so the company leads and the
 * person sits beneath it. Each part falls back rather than blanking: a row with
 * no company is titled by its person, then by its email, and last by its key, so
 * there is no such thing as an untitled row.
 *
 * The sub-line never repeats the title, and it says "No contact name" rather
 * than "Unassigned" — on this screen that word means the account has no OWNER,
 * and reusing it for a missing person would make the two unreadable together.
 */
export function identity(r: CustomerListRow): { title: string; sub: string | null } {
  const org = r.company?.trim() || null;
  const person = `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() || r.contactName?.trim() || null;
  const email = r.email?.trim() || null;
  const title = org || person || email || r.customerKey;
  const bits: string[] = [];
  if (org) bits.push(person ?? "No contact name");
  if (email && email !== title) bits.push(email);
  return { title, sub: bits.join(" · ") || null };
}

export function name(r: CustomerListRow): string {
  return identity(r).title;
}

export function churnClass(risk: number): string {
  if (risk < 34) return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  if (risk < 67) return "bg-amber-500/10 text-amber-700 dark:text-amber-400";
  return "bg-rose-500/10 text-rose-700 dark:text-rose-400";
}

/** Reorder timing in the shared tone vocabulary: late is a risk, approaching is
 *  a warning, and on-cycle is simply fine. */
export const REORDER_TONE: Record<string, Tone> = {
  overdue: "risk",
  due_soon: "warn",
  on_track: "ok",
  not_due: "neutral",
};

export const dash = <span className="text-muted-foreground">—</span>;

/** Inline pipeline-stage editor for a contacts-list row: a compact stage pill
 * that opens the shared dropdown menu and PATCHes the
 * contact's profile. Optimistic — the pill updates immediately and reverts on
 * error, so re-sorting/refetching the whole page isn't needed. */
export function PipelineStageCell({ customerKey, initial }: { customerKey: string; initial: string | null }) {
  const [stage, setStage] = useState<string | null>(initial);
  const [saving, setSaving] = useState(false);

  async function choose(next: string | null) {
    if (next === stage) return;
    const prev = stage;
    setStage(next); // optimistic
    setSaving(true);
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pipelineStage: next }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setStage(prev); // revert
      toast.error("Couldn't update stage");
    } finally {
      setSaving(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={saving}
        aria-label="Change pipeline stage"
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium outline-none transition-opacity hover:opacity-80 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 ${
          stage ? dealStageBadgeClass(stage) : "border border-dashed text-muted-foreground"
        }`}
      >
        {stage ? dealStageLabel(stage) : "Set stage"}
        <ChevronDownIcon className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-44">
        {DEAL_STAGES.map((s) => (
          <DropdownMenuItem key={s.value} onClick={() => choose(s.value)} className="justify-between">
            <span className="inline-flex items-center gap-2">
              <span className={`inline-block size-2 rounded-full ${dealStageDotClass(s.value)}`} />
              {s.label}
            </span>
            {stage === s.value ? <CheckIcon className="size-3.5 text-muted-foreground" /> : null}
          </DropdownMenuItem>
        ))}
        {stage ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => choose(null)} className="text-muted-foreground">
              Clear stage
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** When a contact has a live (open) deal, the pipeline column shows THAT deal's
 * stage — the source of truth — as a read-only badge linking to the contact's
 * deals, so the list never contradicts the Deals board. The stage is changed on
 * the deal itself, not inline here. */
export function OpenDealBadge({ customerKey, deal }: { customerKey: string; deal: OpenDeal }) {
  return (
    <Link
      href={`/contacts/${encodeURIComponent(customerKey)}#deals`}
      title={`Open deal: ${deal.title} — click to view`}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium transition-opacity hover:opacity-80 ${dealStageBadgeClass(deal.stage)}`}
    >
      <WorkflowIcon className="size-3" />
      {dealStageLabel(deal.stage)}
    </Link>
  );
}

/** Contacts-list "Call" cell: the contact's phone as a click-to-dial link plus a
 * copy button. The Log-call action lives as an icon next to quick-edit in the
 * Customer column (feedback #13).
 *
 * `compact` is the same two affordances at icon size, pinned inside the Contact
 * cell. The full column is now OFF by default (the redesigned list shows eight
 * columns, and a phone number is not one a manager scans) — but click-to-dial is
 * the single most-used control on this page for a rep, so it does not leave the
 * row when the column does. Turning the column back on in Columns restores the
 * readable number. */
export function ContactCallCell({ phone, compact = false }: { phone: string | null; compact?: boolean }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!phone) return;
    try {
      await navigator.clipboard.writeText(phone);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy the number");
    }
  }

  if (compact) {
    if (!phone) return null;
    return (
      <a
        href={`tel:${phone.replace(/[^\d+]/g, "")}`}
        title={`Call ${phone}`}
        aria-label={`Call ${phone}`}
        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <PhoneIcon className="size-3.5" />
      </a>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {phone ? (
        // Dial link and copy button are SIBLINGS — an <a> nested inside a <button>
        // is invalid HTML and hydration-fragile.
        <span className="group inline-flex items-center gap-1 text-sm tabular-nums">
          <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="rounded px-1 py-0.5 text-foreground hover:bg-muted hover:underline">
            {phone}
          </a>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={copy}
            title={copied ? "Copied" : "Copy number"}
            aria-label="Copy number"
            className="size-5"
          >
            {copied ? (
              <CheckIcon className="size-3.5 text-emerald-600" />
            ) : (
              <CopyIcon className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
            )}
          </Button>
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">No number</span>
      )}
    </div>
  );
}

/**
 * "21 days overdue" / "due now" / "in 4 days" — the reorder timing as a phrase
 * a reader can act on, rather than a predicted date they have to subtract from
 * today. The dot goes rose only when the account is a FULL cycle late (a
 * 41-day buyer 21 days over is a lapse; 3 days over is noise), amber for any
 * lesser overdue or due-soon, and stays muted otherwise. No prediction means
 * no dot and a hint that says what would earn one.
 */
export function ReorderDueCell({ r }: { r: CustomerListRow }) {
  const days = r.daysUntilDue;
  if (days == null || r.reorderConfidence === "none") {
    return (
      <span className="text-muted-foreground" title="Needs at least two paid orders and a steady gap between them.">
        not enough data
      </span>
    );
  }
  const cycle = toNumber(r.medianInterpurchaseDays) ?? 14;
  const tone: Tone = days <= -cycle ? "risk" : days <= 0 || r.reorderStatus === "due_soon" ? "warn" : "neutral";
  const phrase = days < 0 ? `${-days} days overdue` : days === 0 ? "due now" : `in ${days} days`;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <StatusDot tone={tone} />
      <span className={cn(tone !== "neutral" && "font-medium", TONE_TEXT[tone])}>{phrase}</span>
    </span>
  );
}
