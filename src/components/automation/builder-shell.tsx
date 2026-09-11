"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { RiArrowDownSLine, RiMoreLine, RiPencilLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/modal";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { CanvasBuilder, type BuilderPanelId } from "./canvas-builder";
import { AutomationBuilder } from "./automation-builder";
import { ApprovalsPanel } from "./approvals-panel";
import { EnrollmentsPanel } from "./enrollments-panel";
import { ConversionPanel } from "./conversion-panel";
import type { AutomationGoal, AutomationExitRule } from "@/lib/automation/types";
import type { Automation, MessageTemplateRow } from "@/db/schema";
import type { PendingActionView, EnrollmentView } from "@/lib/automation/store";
import type { AutomationStepStats } from "@/lib/automation/stats";
import type { NodeStats } from "./nodes";

/** What the overflow menu — and the canvas rail — can open over the canvas. */
type BuilderPanel = BuilderPanelId | "rename";

const PANEL_TITLES: Record<Exclude<BuilderPanel, "rename">, { title: string; description: string }> = {
  sequence: {
    title: "Sequence",
    description: "The same steps as the canvas, as an ordered list. Edits here and on the canvas are the same automation.",
  },
  approvals: { title: "Approvals", description: "Messages waiting for someone to approve before they send." },
  enrollments: { title: "Enrollments", description: "Who is moving through this automation, and what it has produced." },
};

/**
 * Overflow menu for the builder toolbar. Plain-React dropdown, not base-ui Menu
 * (see memory: base-ui's Menu crashes the page in this app).
 */
function BuilderMenu({
  approvals,
  enrollments,
  onOpen,
}: {
  approvals: number;
  enrollments: number;
  onOpen: (panel: BuilderPanel) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Surfaced on the button itself: approvals are blocking work — a send is
  // waiting on a person — so the count has to be visible without opening the
  // menu, or the menu would hide the one thing that needs attention.
  const items: { panel: BuilderPanel; label: string; count?: number }[] = [
    { panel: "sequence", label: "Sequence" },
    { panel: "approvals", label: "Approvals", count: approvals },
    { panel: "enrollments", label: "Enrollments", count: enrollments },
    { panel: "rename", label: "Rename…" },
  ];

  return (
    <div className="relative" ref={ref}>
      <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <RiMoreLine className="size-4" />
        More
        {approvals > 0 ? (
          <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold tabular-nums text-white">
            {approvals}
          </span>
        ) : null}
        <RiArrowDownSLine className={`size-3 transition-transform ${open ? "rotate-180" : ""}`} />
      </Button>
      {open ? (
        <div role="menu" className="absolute right-0 top-full z-50 mt-1 w-52 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg">
          {items.map((it) => (
            <button
              key={it.panel}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpen(it.panel);
              }}
              className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-accent"
            >
              <span>{it.label}</span>
              {it.count && it.count > 0 ? (
                <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-muted px-1 text-[10px] font-semibold tabular-nums">
                  {it.count}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Full-screen chrome for the automation canvas (route /automation/[id]/build).
 *
 * TWO bars total, deliberately: the app-shell's top bar (whose breadcrumb
 * "Automation / {name} / Build" is both the back-link and the title) and the
 * canvas's own builder bar, which carries the flow's identity, its lifetime
 * numbers and the two decisions (pause/activate, save). This shell adds none of
 * its own.
 *
 * It used to add a third, carrying an editable name, a trigger summary and four
 * view tabs — all of which were redundant or misplaced. The name already reads
 * in the breadcrumb above it; the trigger already renders as the Trigger node on
 * the canvas itself; and "Canvas" was never a peer of the other three — it is
 * the page. So the canvas is now always mounted and the other views open OVER
 * it from the toolbar's overflow menu. That also fixes a real trap in the old
 * tab strip: switching to Approvals unmounted the canvas, and with it the only
 * Save button, so a half-built flow could be lost by clicking a tab.
 *
 * The approval queue and the enrollment totals now ALSO live in the canvas's
 * own inspector rail, which is where a person opening a live flow looks first;
 * the menu keeps the doors that have nowhere else to be (the linear Sequence
 * view, which is the only trigger editor, and Rename).
 */
export function BuilderShell({
  automation,
  templates,
  segments,
  approvals,
  enrollments,
  stats,
  totals,
  attribution,
  currency,
  attributedRevenue = null,
  locked,
}: {
  automation: Automation;
  templates: MessageTemplateRow[];
  segments: { id: number; name: string; mode?: string | null }[];
  approvals: PendingActionView[];
  enrollments: EnrollmentView[];
  stats?: Record<string, NodeStats>;
  totals: AutomationStepStats["totals"];
  attribution?: { orders: number; revenue: string; buyers: number };
  currency?: string;
  /** Attributed revenue already formatted on the server, where the project's
   * currency and "show pennies" setting live. */
  attributedRevenue?: string | null;
  locked?: boolean;
}) {
  const [name, setName] = useState(automation.name);
  const [draftName, setDraftName] = useState(automation.name);
  const [panel, setPanel] = useState<BuilderPanel | null>(null);

  // Warn on tab-close/refresh while there might be unsaved canvas edits. The
  // canvas owns the true dirty flag; this is a coarse belt-and-braces guard that
  // only arms once the user has touched the builder.
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!touched) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [touched]);

  async function saveName() {
    const next = draftName.trim();
    setPanel(null);
    if (!next || next === name) {
      setDraftName(name);
      return;
    }
    const previous = name;
    setName(next); // optimistic — the breadcrumb above reads this
    const res = await fetch(`/api/automations/${automation.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: next }),
    });
    if (!res.ok) {
      setName(previous);
      setDraftName(previous);
      toast.error("Couldn't rename");
    }
  }

  const meta = panel && panel !== "rename" ? PANEL_TITLES[panel] : null;

  let body: ReactNode = null;
  if (panel === "sequence") {
    body = <AutomationBuilder automation={automation} segments={segments} templates={templates} />;
  } else if (panel === "approvals") {
    body = <ApprovalsPanel actions={approvals} />;
  } else if (panel === "enrollments") {
    body = (
      <div className="space-y-5">
        <ConversionPanel
          automationId={automation.id}
          goal={(automation.goal as AutomationGoal | null) ?? null}
          exitRule={(automation.exitRule as AutomationExitRule | null) ?? null}
          capExempt={automation.capExempt}
          totals={totals}
          attribution={attribution}
          currency={currency}
        />
        <EnrollmentsPanel enrollments={enrollments} />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" onPointerDownCapture={() => setTouched(true)}>
      {/* The top-bar breadcrumb ("Automation / {name} / Build") is the back-link
          and title — publish the live name so renames update it instantly. */}
      <SetBreadcrumb path={`/automation/${automation.id}`} label={name.trim() || "Untitled automation"} />

      <div className="min-h-0 flex-1">
        <CanvasBuilder
          automation={automation}
          templates={templates}
          name={name}
          segments={segments}
          stats={stats}
          totals={totals}
          attributedRevenue={attributedRevenue}
          approvals={approvals}
          locked={locked}
          fullHeight
          onOpenPanel={(p) => setPanel(p)}
          toolbarExtra={
            <BuilderMenu
              approvals={approvals.length}
              enrollments={enrollments.length}
              onOpen={(p) => {
                if (p === "rename") setDraftName(name);
                setPanel(p);
              }}
            />
          }
        />
      </div>

      {/* Rename is a small focused dialog rather than an inline field: the name
          lives in the breadcrumb now, and a permanently-visible input just to
          support an occasional rename is what made the old third bar exist. */}
      <Modal open={panel === "rename"} onClose={() => setPanel(null)} size="sm">
        <ModalHeader title="Rename automation" onClose={() => setPanel(null)} />
        <ModalBody>
          <div className="flex items-center gap-2">
            <input
              autoFocus
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveName();
                if (e.key === "Escape") setPanel(null);
              }}
              className="min-w-0 flex-1 rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button size="sm" className="gap-1.5" onClick={() => void saveName()}>
              <RiPencilLine className="size-4" /> Save
            </Button>
          </div>
        </ModalBody>
      </Modal>

      <Modal open={Boolean(meta)} onClose={() => setPanel(null)} size="4xl">
        {meta ? (
          <>
            <ModalHeader title={meta.title} description={meta.description} onClose={() => setPanel(null)} />
            <ModalBody>{body}</ModalBody>
          </>
        ) : null}
      </Modal>
    </div>
  );
}
