"use client";

import { useState } from "react";
import { RiSparkling2Line, RiLoader4Line, RiRefreshLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

type State =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; text: string }
  | { status: "unconfigured" }
  | { status: "error"; message: string };

/**
 * Opt-in AI reading of a single chart. Costs nothing until clicked (keeps the
 * page fast/cheap). Sends the chart's already-computed data to
 * /api/insights/explain, which grounds the model in exactly those numbers — no
 * figure here is invented.
 */
export function ExplainChart({ kind, title, data }: { kind: string; title: string; data: unknown }) {
  const [state, setState] = useState<State>({ status: "idle" });

  async function run() {
    setState({ status: "loading" });
    try {
      const res = await fetch("/api/insights/explain", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, title, data }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        text?: string;
        unconfigured?: boolean;
        error?: string;
      };
      if (d.unconfigured) return setState({ status: "unconfigured" });
      if (!res.ok || !d.text) throw new Error(d.error ?? "Could not read this chart");
      setState({ status: "done", text: d.text });
    } catch (e) {
      setState({ status: "error", message: e instanceof Error ? e.message : "Could not read this chart" });
    }
  }

  if (state.status === "idle") {
    return (
      <div className="mt-3 border-t pt-2">
        <Button variant="ghost" size="xs" onClick={run} className="text-muted-foreground">
          <RiSparkling2Line className="size-3.5" /> Explain this chart
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-3 space-y-1.5 border-t pt-2">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        <RiSparkling2Line className="size-3.5" /> AI reading
        {state.status === "done" ? (
          <Button variant="ghost" size="icon-xs" className="ml-auto" onClick={run} title="Regenerate">
            <RiRefreshLine className="size-3" />
          </Button>
        ) : null}
      </div>
      {state.status === "loading" ? (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <RiLoader4Line className="size-3.5 animate-spin" /> Reading the numbers…
        </p>
      ) : state.status === "done" ? (
        <p className="text-sm">{state.text}</p>
      ) : state.status === "unconfigured" ? (
        <p className="text-sm text-muted-foreground">
          Add an AI key in Settings → Connectors to explain charts.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{state.message}</p>
      )}
    </div>
  );
}
