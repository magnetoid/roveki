"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { RiLoader4Line, RiRefreshLine, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
        <p key={`p${i}`} className="font-medium">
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

  return (
    <Card className="animate-rise [--card-spacing:--spacing(5)]">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <RiSparkling2Line className="size-4 text-primary" /> Plan my day
        </CardTitle>
        <CardDescription>
          AI reads your tasks, due-to-reorder and at-risk accounts, and recent notes, then tells you what to tackle first.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {plan === null ? (
          <Button onClick={run} disabled={loading} className="min-h-10">
            {loading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSparkling2Line className="size-4" />} Plan my day with AI
          </Button>
        ) : (
          <div className="space-y-3 animate-in fade-in-0">
            <div className="space-y-2 text-sm leading-relaxed">{renderPlan(plan)}</div>
            <div className="flex items-center gap-3">
              <Button variant="outline" size="sm" onClick={run} disabled={loading}>
                {loading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiRefreshLine className="size-4" />} Regenerate
              </Button>
              <span className="text-xs text-muted-foreground">via {model || "rules"}</span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
