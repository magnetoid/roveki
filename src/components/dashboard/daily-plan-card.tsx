"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { RiLoader4Line, RiRefreshLine, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>,
  );
}

function renderPlan(text: string): ReactNode[] {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const out: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = (key: string) => {
    if (bullets.length) {
      out.push(
        <ul key={key} className="ml-1 list-disc space-y-1 pl-4">
          {bullets.map((b, i) => (
            <li key={i}>{inline(b)}</li>
          ))}
        </ul>,
      );
      bullets = [];
    }
  };
  lines.forEach((l, i) => {
    if (/^[-*]\s+/.test(l)) bullets.push(l.replace(/^[-*]\s+/, ""));
    else {
      flush(`u${i}`);
      out.push(
        <p key={`p${i}`} className="font-bold">
          {inline(l)}
        </p>,
      );
    }
  });
  flush("uend");
  return out;
}

export function DailyPlanCard() {
  const [plan, setPlan] = useState<string | null>(null);
  const [model, setModel] = useState("");
  const [loading, setLoading] = useState(false);

  async function run() {
    setLoading(true);
    try {
      const res = await fetch("/api/dashboard/plan", { method: "POST" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Failed");
      setPlan(d.plan ?? "");
      setModel(d.model ?? "");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to plan");
    } finally {
      setLoading(false);
    }
  }

  // A rail card, not a panel: it sits beside the worklist as Kaisha's reading
  // of it, and reads the same list the page already shows rather than a
  // different one. The plan is fetched on request — an AI call on every page
  // load would be paid for by everyone who only wanted the list.
  return (
    <section id="kaisha" className="scroll-mt-24 rounded-[10px] border border-sky-500/25 bg-sky-500/10 p-3.5">
      <div className="flex items-center gap-2">
        <span className="flex size-5 items-center justify-center rounded-[5px] bg-sky-600 text-10p5 font-black text-white" aria-hidden>
          K
        </span>
        <h3 className="text-13 font-black text-foreground">Kaisha&apos;s read on today</h3>
      </div>
      {plan === null ? (
        <>
          <p className="mt-2 text-12p5 leading-[1.5] text-muted-foreground">
            Reads the list on the left, your notes and what is due, then says what to lead with and what to leave.
          </p>
          <Button onClick={run} disabled={loading} size="sm" className="mt-3">
            {loading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSparkling2Line className="size-4" />} Plan my day
          </Button>
        </>
      ) : (
        <div className="mt-2 space-y-3 animate-in fade-in-0">
          <div className="space-y-2 text-12p5 leading-[1.55] text-foreground">{renderPlan(plan)}</div>
          <div className="flex items-center gap-3">
            <Button variant="outline" size="sm" onClick={run} disabled={loading}>
              {loading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiRefreshLine className="size-4" />} Regenerate
            </Button>
            <span className="text-11 text-muted-foreground">via {model || "rules"}</span>
          </div>
        </div>
      )}
    </section>
  );
}
