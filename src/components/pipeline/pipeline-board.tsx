"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ClockIcon, ExternalLinkIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { DEAL_STAGES } from "@/lib/crm/constants";
import { formatCurrency, formatDate, initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { InputDialog } from "@/components/ui/confirm-dialog";
import type { BoardDeal } from "@/lib/crm/deals";

/** Per-stage win probability (for weighted/forecast value) + accent colour. */
const STAGE_META: Record<string, { prob: number; dot: string; bar: string }> = {
  lead: { prob: 0.05, dot: "bg-slate-400", bar: "border-l-slate-400" },
  contacted: { prob: 0.1, dot: "bg-sky-400", bar: "border-l-sky-400" },
  sample_sent: { prob: 0.2, dot: "bg-cyan-400", bar: "border-l-cyan-400" },
  interested: { prob: 0.35, dot: "bg-teal-400", bar: "border-l-teal-400" },
  quote_sent: { prob: 0.55, dot: "bg-amber-400", bar: "border-l-amber-400" },
  awaiting: { prob: 0.7, dot: "bg-orange-400", bar: "border-l-orange-400" },
  first_order: { prob: 0.9, dot: "bg-lime-500", bar: "border-l-lime-500" },
  converted: { prob: 1, dot: "bg-emerald-500", bar: "border-l-emerald-500" },
  lost: { prob: 0, dot: "bg-rose-400", bar: "border-l-rose-400" },
};
const stageLabel = (v: string) => DEAL_STAGES.find((s) => s.value === v)?.label ?? v;
const isOpenStage = (v: string) => v !== "converted" && v !== "lost";
const num = (v: unknown) => Number(v) || 0;

// Time-derived flags take an explicit `nowMs` (passed from the server) instead of
// calling new Date()/Date.now() during render — otherwise SSR and client hydration
// disagree near midnight / across timezones, a hydration mismatch.
function startOfToday(nowMs: number): number {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function daysSince(value: string | Date | null, nowMs: number): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((nowMs - t) / 86_400_000);
}
function isOverdue(deal: BoardDeal, nowMs: number): boolean {
  if (!deal.expectedCloseAt || !isOpenStage(deal.stage)) return false;
  const t = new Date(deal.expectedCloseAt).getTime();
  return !Number.isNaN(t) && t < startOfToday(nowMs);
}
function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-xl leading-none font-semibold tracking-tight tabular-nums">{value}</div>
      {hint ? <div className="text-xs text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

export function PipelineBoard({ deals, currency, nowMs }: { deals: BoardDeal[]; currency: string; nowMs: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [selected, setSelected] = useState<BoardDeal | null>(null);
  const [losing, setLosing] = useState<BoardDeal | null>(null);

  const byStage: Record<string, BoardDeal[]> = {};
  for (const s of DEAL_STAGES) byStage[s.value] = [];
  for (const d of deals) (byStage[d.stage] ??= []).push(d);

  const openDeals = deals.filter((d) => isOpenStage(d.stage));
  const openValue = openDeals.reduce((a, d) => a + num(d.value), 0);
  const forecast = openDeals.reduce((a, d) => a + num(d.value) * (STAGE_META[d.stage]?.prob ?? 0), 0);
  const wonDeals = deals.filter((d) => d.stage === "converted");
  const wonValue = wonDeals.reduce((a, d) => a + num(d.value), 0);
  const maxStageCount = Math.max(1, ...DEAL_STAGES.map((s) => (byStage[s.value] ?? []).length));

  function move(d: BoardDeal, next: string, reasonLost?: string) {
    if (next === d.stage) return;
    start(async () => {
      const body: Record<string, unknown> = { stage: next };
      if (next === "lost") body.reasonLost = reasonLost ?? "";
      const res = await fetch(`/api/deals/${d.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        setSelected(null);
        router.refresh();
      } else toast.error("Could not move deal");
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Kpi label="Open deals" value={String(openDeals.length)} />
        <Kpi label="Open value" value={formatCurrency(openValue, currency)} hint="ex-VAT, all open stages" />
        <Kpi label="Weighted forecast" value={formatCurrency(forecast, currency)} hint="value × stage probability" />
        <Kpi label="Converted" value={String(wonDeals.length)} hint={formatCurrency(wonValue, currency)} />
      </div>

      {/* Funnel overview — one proportional bar per stage (by deal count), always
          on one screen. Open stages also show their weighted value in the tiles. */}
      <div className="rounded-xl border bg-card p-4">
        <div className="mb-3 text-sm font-medium">Funnel</div>
        <div className="space-y-1.5">
          {DEAL_STAGES.map((stage) => {
            const items = byStage[stage.value] ?? [];
            const sum = items.reduce((a, d) => a + num(d.value), 0);
            const meta = STAGE_META[stage.value];
            const pct = Math.round((items.length / maxStageCount) * 100);
            return (
              <div key={stage.value} className="flex items-center gap-3">
                <span className="flex w-28 shrink-0 items-center gap-1.5 text-xs font-medium sm:w-32">
                  <span className={cn("size-2 shrink-0 rounded-full", meta?.dot ?? "bg-muted-foreground")} />
                  <span className="truncate">{stage.label}</span>
                </span>
                <div className="h-4 flex-1 overflow-hidden rounded bg-muted">
                  <div
                    className={cn("h-full rounded transition-all", meta?.dot ?? "bg-muted-foreground")}
                    style={{ width: `${items.length ? Math.max(pct, 4) : 0}%` }}
                  />
                </div>
                <span className="w-24 shrink-0 text-right text-xs tabular-nums text-muted-foreground sm:w-28">
                  <span className="font-medium text-foreground">{items.length}</span>
                  {sum > 0 ? ` · ${formatCurrency(sum, currency)}` : ""}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Stage tiles — wrap into rows by screen width, never scroll sideways. */}
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {DEAL_STAGES.map((stage) => {
          const items = byStage[stage.value] ?? [];
          const sum = items.reduce((a, d) => a + num(d.value), 0);
          const weighted = sum * (STAGE_META[stage.value]?.prob ?? 0);
          const meta = STAGE_META[stage.value];
          return (
            <div key={stage.value} className="overflow-hidden rounded-xl border bg-card">
              <div className={cn("h-1", meta?.dot ?? "bg-muted-foreground")} />
              <div className="p-3">
              <div className="mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <span className={cn("size-2 rounded-full", meta?.dot ?? "bg-muted-foreground")} />
                  {stage.label}
                </span>
                <span className="text-xs text-muted-foreground">{items.length}</span>
              </div>
              <div className="mb-2 text-xs text-muted-foreground">
                {sum > 0 ? (
                  <>
                    {formatCurrency(sum, currency)}
                    {isOpenStage(stage.value) ? ` · ~${formatCurrency(weighted, currency)}` : ""}
                  </>
                ) : (
                  "—"
                )}
              </div>
              <div className="space-y-2">
                {items.length === 0 ? (
                  <p className="py-3 text-center text-xs text-muted-foreground">No deals</p>
                ) : (
                  items.map((d) => {
                    const overdue = isOverdue(d, nowMs);
                    const age = daysSince(d.createdAt, nowMs);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => setSelected(d)}
                        className={cn(
                          "w-full rounded-md border border-l-4 bg-card p-2.5 text-left shadow-sm transition-colors outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50",
                          meta?.bar ?? "border-l-muted-foreground",
                        )}
                      >
                        {d.customerName ? (
                          <div className="truncate text-xs text-muted-foreground">{d.customerName}</div>
                        ) : null}
                        <div className="text-sm font-medium leading-tight">{d.title}</div>
                        <div className="mt-1.5 flex items-center justify-between gap-2">
                          <span className="text-sm font-medium tabular-nums">
                            {d.value ? formatCurrency(d.value, currency) : "—"}
                          </span>
                          <span
                            className="flex size-5 items-center justify-center rounded-full bg-muted text-2xs font-medium text-muted-foreground"
                            title={d.ownerName ?? "Unassigned"}
                          >
                            {initials(d.ownerName, "—")}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          {d.expectedCloseAt ? (
                            <span className={cn("inline-flex items-center gap-0.5", overdue && "font-medium text-rose-600 dark:text-rose-400")}>
                              {overdue ? <TriangleAlertIcon className="size-3" /> : null}
                              {formatDate(d.expectedCloseAt)}
                            </span>
                          ) : null}
                          {age != null && age >= 14 && isOpenStage(d.stage) ? (
                            <span className="inline-flex items-center gap-0.5" title="Days since created">
                              <ClockIcon className="size-3" />
                              {age}d
                            </span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
              </div>
            </div>
          );
        })}
      </div>

      {selected ? (
        <>
          <div className="fixed inset-0 z-40 bg-black/50 animate-fade" onClick={() => setSelected(null)} />
          <div className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l bg-card shadow-xl sm:w-[420px]">
            <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
              <div className="min-w-0">
                <div className="truncate font-medium">{selected.title}</div>
                <div className="truncate text-sm text-muted-foreground">
                  {selected.customerKey ? (
                    <Link href={`/contacts/${encodeURIComponent(selected.customerKey)}`} className="hover:underline">
                      {selected.customerName ?? selected.customerKey}
                    </Link>
                  ) : (
                    "No linked customer"
                  )}
                </div>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setSelected(null)} aria-label="Close">
                <XIcon className="size-4" />
              </Button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-4">
              <div className="flex items-center gap-2">
                <span className={cn("size-2.5 rounded-full", STAGE_META[selected.stage]?.dot ?? "bg-muted-foreground")} />
                <span className="text-sm font-medium">{stageLabel(selected.stage)}</span>
              </div>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <Field label="Value">{selected.value ? formatCurrency(selected.value, currency) : "—"}</Field>
                <Field label="Weighted">
                  {selected.value
                    ? formatCurrency(num(selected.value) * (STAGE_META[selected.stage]?.prob ?? 0), currency)
                    : "—"}
                </Field>
                <Field label="Expected close">
                  {selected.expectedCloseAt ? (
                    <span className={cn(isOverdue(selected, nowMs) && "font-medium text-rose-600 dark:text-rose-400")}>
                      {formatDate(selected.expectedCloseAt)}
                      {isOverdue(selected, nowMs) ? " · overdue" : ""}
                    </span>
                  ) : (
                    "—"
                  )}
                </Field>
                <Field label="Owner">{selected.ownerName ?? "Unassigned"}</Field>
                {selected.productsInterest ? <Field label="Products of interest" wide>{selected.productsInterest}</Field> : null}
                {selected.competitor ? <Field label="Competitor" wide>{selected.competitor}</Field> : null}
                {selected.reasonLost ? <Field label="Reason lost" wide>{selected.reasonLost}</Field> : null}
                {selected.createdAt ? <Field label="Created">{formatDate(selected.createdAt)}</Field> : null}
              </dl>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">Move stage</Label>
                <NativeSelect
                  value={selected.stage}
                  disabled={pending}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (next === "lost" && next !== selected.stage) setLosing(selected);
                    else move(selected, next);
                  }}
                  className="w-full"
                >
                  {DEAL_STAGES.map((s) => (
                    <NativeSelectOption key={s.value} value={s.value}>
                      {s.value === selected.stage ? `● ${s.label}` : `Move to ${s.label}`}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            </div>

            <div className="space-y-2 border-t p-3">
              <Button variant="default" className="w-full" render={<Link href={`/deals/${selected.id}`} />}>
                <ExternalLinkIcon className="size-4" /> Open deal
              </Button>
              {selected.customerKey ? (
                <Button
                  variant="outline"
                  className="w-full"
                  render={<Link href={`/contacts/${encodeURIComponent(selected.customerKey)}`} />}
                >
                  <ExternalLinkIcon className="size-4" /> Open Customer 360
                </Button>
              ) : null}
            </div>
          </div>
        </>
      ) : null}

      <InputDialog
        open={losing !== null}
        title="Move deal to Lost"
        description="Reason lost (optional):"
        submitLabel="Move to Lost"
        allowEmpty
        onSubmit={(value) => {
          if (losing) move(losing, "lost", value);
        }}
        onClose={() => setLosing(null)}
      />
    </div>
  );
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={cn(wide && "col-span-2")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}
