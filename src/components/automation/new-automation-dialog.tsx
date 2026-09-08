"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiLoader4Line, RiRouteLine, RiSparkling2Line, RiStackLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/modal";
import { cn } from "@/lib/utils";
import { AUTOMATION_RECIPES } from "@/lib/automation/recipes";
import { triggerSummary } from "@/lib/automation/types";

type Mode = "blank" | "template" | "ai";

/** Single entry point for creating an automation — blank / from a template /
 * generate with AI — that always lands in the full-screen builder. */
export function NewAutomationDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("template");
  const [busy, setBusy] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [pending, start] = useTransition();

  function goToBuilder(id: number) {
    router.push(`/automation/${id}/build`);
  }

  async function createBlank() {
    setBusy("blank");
    try {
      const res = await fetch("/api/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Untitled automation", trigger: { type: "manual" }, steps: [] }),
      });
      const d = (await res.json().catch(() => ({}))) as { id?: number; error?: string };
      if (res.ok && d.id) goToBuilder(d.id);
      else toast.error(d.error ?? "Could not create automation");
    } finally {
      setBusy(null);
    }
  }

  async function createFromRecipe(recipeId: string) {
    setBusy(recipeId);
    try {
      const res = await fetch("/api/automations/from-recipe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipeId }),
      });
      const d = (await res.json().catch(() => ({}))) as { id?: number; error?: string };
      if (res.ok && d.id) {
        toast.success("Created from template — review it before enabling");
        goToBuilder(d.id);
      } else {
        toast.error(d.error ?? "Could not create from template");
      }
    } finally {
      setBusy(null);
    }
  }

  function generate() {
    if (!description.trim()) return void toast.error("Describe the automation you want.");
    start(async () => {
      try {
        const res = await fetch("/api/automations/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ description }),
        });
        const d = (await res.json().catch(() => ({}))) as { id?: number; name?: string; error?: string };
        if (!res.ok || !d.id) throw new Error(d.error ?? "Generation failed");
        toast.success(`"${d.name}" drafted — review it before enabling`);
        goToBuilder(d.id);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Generation failed");
      }
    });
  }

  const MODES: { key: Mode; label: string; Icon: typeof RiRouteLine }[] = [
    { key: "template", label: "From template", Icon: RiStackLine },
    { key: "blank", label: "Blank canvas", Icon: RiAddLine },
    { key: "ai", label: "Generate with AI", Icon: RiSparkling2Line },
  ];

  return (
    <Modal open={open} onClose={() => !pending && onClose()} size="lg">
      <ModalHeader title="New automation" onClose={() => !pending && onClose()} />
      <ModalBody className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {MODES.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setMode(m.key)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-lg border p-3 text-center text-sm transition-colors",
                mode === m.key ? "border-primary bg-primary/5" : "hover:bg-muted/50",
              )}
            >
              <m.Icon className={cn("size-5", mode === m.key ? "text-primary" : "text-muted-foreground")} />
              {m.label}
            </button>
          ))}
        </div>

        {mode === "blank" ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Start from an empty canvas — a single trigger, ready for you to add steps.
            </p>
            <Button onClick={createBlank} disabled={busy !== null} className="gap-1.5">
              {busy === "blank" ? <RiLoader4Line className="size-4 animate-spin" /> : <RiAddLine className="size-4" />}
              Open blank builder
            </Button>
          </div>
        ) : null}

        {mode === "template" ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Battle-tested flows to start from. Each opens disabled and approval-first — review and enable when you&apos;re happy.
            </p>
            <div className="grid max-h-[46vh] gap-3 overflow-y-auto sm:grid-cols-2">
              {AUTOMATION_RECIPES.map((r) => (
                <div key={r.id} className="flex flex-col rounded-lg border bg-card p-3">
                  <div className="flex items-center gap-2">
                    <RiRouteLine className="size-4 text-muted-foreground" />
                    <span className="font-medium">{r.name}</span>
                    <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{r.category}</span>
                  </div>
                  <p className="mt-1 flex-1 text-xs text-muted-foreground">{r.description}</p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      {triggerSummary(r.trigger)} · {r.steps.length} step{r.steps.length === 1 ? "" : "s"}
                    </span>
                    <Button size="sm" variant="outline" onClick={() => createFromRecipe(r.id)} disabled={busy !== null}>
                      {busy === r.id ? <RiLoader4Line className="size-4 animate-spin" /> : null} Use
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {mode === "ai" ? (
          <div className="space-y-3">
            <label htmlFor="new-automation-ai" className="text-xs font-medium text-muted-foreground">
              What should this automation do?
            </label>
            <textarea
              id="new-automation-ai"
              rows={5}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe who enters it and what should happen. e.g. 'When a VIP goes quiet for 60 days, email them, wait a week, then create a call task if they still haven't ordered'"
              className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              autoFocus
              disabled={pending}
            />
            <p className="text-xs text-muted-foreground">The draft is created switched off — review the steps in the builder, then enable it.</p>
            <Button onClick={generate} disabled={pending || !description.trim()} className="gap-1.5">
              {pending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSparkling2Line className="size-4" />}
              {pending ? "Generating…" : "Generate & open builder"}
            </Button>
          </div>
        ) : null}
      </ModalBody>
    </Modal>
  );
}
