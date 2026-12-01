"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, PlusIcon, SparklesIcon, SquarePlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  LIFECYCLE_STAGES,
  FREQUENCY_BANDS,
  RFM_SEGMENTS,
  REORDER_STATUSES,
} from "@/lib/analytics/constants";
import { FREQUENCY_BAND_LABELS, REORDER_LABELS } from "@/lib/ui/labels";
import { CALL_OUTCOMES } from "@/lib/crm/constants";
import type { Comparator, Condition, ConditionField, SegmentCriteria } from "@/lib/segments/types";
import { HEALTH_STATUSES, REORDER_CONFIDENCES } from "@/lib/analytics/scoring";
import { useStoreOn } from "@/components/plugins-provider";
import { STORE_SEGMENT_FIELDS, withoutStore } from "@/lib/store/visibility";

type Kind = "enum" | "number" | "product" | "productCount" | "window";

interface FieldDef {
  /** Typed against the DSL, not `string`: a field offered here that the API
   * would reject is exactly the bug this list used to carry (see types.ts). */
  value: ConditionField;
  label: string;
  kind: Kind;
  options?: { value: string; label: string }[];
}

const FIELDS: FieldDef[] = [
  { value: "rfmSegment", label: "RFM segment", kind: "enum", options: RFM_SEGMENTS.map((s) => ({ value: s, label: s })) },
  { value: "lifecycleStage", label: "Lifecycle stage", kind: "enum", options: LIFECYCLE_STAGES.map((s) => ({ value: s, label: s })) },
  { value: "frequencyBand", label: "Frequency band", kind: "enum", options: FREQUENCY_BANDS.map((b) => ({ value: b, label: FREQUENCY_BAND_LABELS[b] })) },
  { value: "reorderStatus", label: "Reorder status", kind: "enum", options: REORDER_STATUSES.map((s) => ({ value: s, label: REORDER_LABELS[s] ?? s })) },
  { value: "totalSpent", label: "Total spent (ex-VAT)", kind: "number" },
  { value: "clv", label: "Lifetime value (ex-VAT)", kind: "number" },
  { value: "ordersCount", label: "Order count", kind: "number" },
  { value: "frequency365", label: "Orders (last 365d)", kind: "number" },
  { value: "recencyDays", label: "Days since last order", kind: "number" },
  { value: "aov", label: "Avg order value (ex-VAT)", kind: "number" },
  { value: "daysUntilDue", label: "Days until due", kind: "number" },
  // The nightly model, finally reachable. Health is offered as its status band
  // rather than only the raw score, because "At risk" is the question people
  // actually ask; the 0-100 score is there for finer cuts.
  {
    value: "healthStatus",
    label: "Health",
    kind: "enum",
    options: HEALTH_STATUSES.map((s) => ({ value: s, label: s })),
  },
  // Pair this with "Days until due" to get a follow-up list worth working. On
  // its own, "overdue" returns thousands of clinics whose predicted date is
  // right less than a third of the time — the measured rates per band are on
  // Admin → Health.
  {
    value: "reorderConfidence",
    label: "Reorder date confidence",
    kind: "enum",
    options: REORDER_CONFIDENCES.map((c) => ({
      value: c,
      label: c === "none" ? "none (no prediction)" : c,
    })),
  },
  { value: "churnRisk", label: "Churn risk (0-100)", kind: "number" },
  { value: "predictedClv", label: "Predicted value (ex-VAT)", kind: "number" },
  { value: "healthScore", label: "Health score (0-100)", kind: "number" },
  { value: "boughtProduct", label: "Bought product", kind: "product" },
  { value: "notBoughtProduct", label: "Did NOT buy product", kind: "product" },
  { value: "timesBoughtProduct", label: "Times bought product", kind: "productCount" },
  { value: "spentInLastDays", label: "Spent in last N days (ex-VAT)", kind: "window" },
  // Reads as an enum and behaves as one, but compiles to "the outcome of the most
  // recent logged call" — see the lastCallOutcome case in segments/evaluate.ts.
  {
    value: "lastCallOutcome",
    label: "Last call outcome",
    kind: "enum",
    options: CALL_OUTCOMES.map((o) => ({ value: o.value, label: o.label })),
  },
];

const NUM_OPS: { value: Comparator; label: string }[] = [
  { value: "gte", label: "≥" },
  { value: "gt", label: ">" },
  { value: "lte", label: "≤" },
  { value: "lt", label: "<" },
  { value: "eq", label: "=" },
];
const ENUM_OPS: { value: Comparator; label: string }[] = [
  { value: "eq", label: "is" },
  { value: "ne", label: "is not" },
];

interface Row {
  field: string;
  op: Comparator;
  value: string;
  productId: string;
  days: string;
}

const newRow = (storeOn = true): Row =>
  storeOn
    ? { field: "rfmSegment", op: "eq", value: "Champions", productId: "", days: "90" }
    : { field: "lastCallOutcome", op: "eq", value: CALL_OUTCOMES[0]?.value ?? "", productId: "", days: "90" };

/** The fields a row's picker offers. Store fields are only hidden from NEW
 * choices: the field a row already has stays so it never blanks. */
function fieldChoices(current: string, storeOn: boolean): FieldDef[] {
  const hidden = new Set(STORE_SEGMENT_FIELDS);
  hidden.delete(current);
  return withoutStore(FIELDS, (f) => f.value, hidden, storeOn);
}

function fieldDef(field: string): FieldDef {
  return FIELDS.find((f) => f.value === field) ?? FIELDS[0];
}

function rowToCondition(r: Row): Condition | null {
  const def = fieldDef(r.field);
  switch (def.kind) {
    case "enum":
      return r.value ? { field: r.field as Condition["field"], op: r.op, value: r.value } : null;
    case "number":
      return r.value !== "" ? { field: r.field as Condition["field"], op: r.op, value: Number(r.value) } : null;
    case "product":
      return r.productId ? { field: r.field as Condition["field"], op: "eq", productId: Number(r.productId) } : null;
    case "productCount":
      return r.productId && r.value !== ""
        ? { field: "timesBoughtProduct", op: r.op, value: Number(r.value), productId: Number(r.productId) }
        : null;
    case "window":
      return r.value !== ""
        ? { field: "spentInLastDays", op: r.op, value: Number(r.value), days: Number(r.days) || 90 }
        : null;
  }
}

export function SegmentToolbar({
  products,
  hasSegments,
}: {
  products: { id: number; name: string }[];
  hasSegments: boolean;
}) {
  const router = useRouter();
  const storeOn = useStoreOn();
  const [installing, setInstalling] = useState(false);
  const [open, setOpen] = useState<null | "dynamic" | "manual">(null);

  async function install() {
    setInstalling(true);
    const t = toast.loading("Installing & evaluating templates…");
    try {
      const res = await fetch("/api/segments/install", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Install failed");
      toast.success(`Installed ${data.installed} templates · ${data.members} memberships`, { id: t });
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Install failed", { id: t });
    } finally {
      setInstalling(false);
    }
  }

  return (
    <>
      {/* Every prebuilt template is built on store data. */}
      {storeOn ? (
        <Button variant="outline" size="sm" disabled={installing} onClick={install}>
          {installing ? <LoaderCircleIcon className="animate-spin" /> : <SquarePlusIcon />}
          {hasSegments ? "Refresh templates" : "Install templates"}
        </Button>
      ) : null}
      <Button variant="outline" size="sm" onClick={() => setOpen("manual")}>
        <PlusIcon /> New list
      </Button>
      <Button size="sm" onClick={() => setOpen("dynamic")}>
        <PlusIcon /> New segment
      </Button>
      {/* key remounts the builder per open-mode so the type preselects cleanly */}
      <SegmentBuilder
        key={open ?? "closed"}
        open={open !== null}
        initialMode={open ?? "dynamic"}
        onOpenChange={(v) => setOpen(v ? "dynamic" : null)}
        products={products}
      />
    </>
  );
}

function SegmentBuilder({
  open,
  onOpenChange,
  products,
  initialMode = "dynamic",
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  products: { id: number; name: string }[];
  initialMode?: "dynamic" | "manual";
}) {
  const router = useRouter();
  const storeOn = useStoreOn();
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"dynamic" | "manual">(initialMode);
  const [match, setMatch] = useState<"all" | "any">("all");
  const [rows, setRows] = useState<Row[]>([newRow(storeOn)]);
  const [count, setCount] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const criteria = useMemo<SegmentCriteria>(
    () => ({ match, conditions: rows.map(rowToCondition).filter((c): c is Condition => c !== null) }),
    [match, rows],
  );

  useEffect(() => {
    // Manual segments have no rules to preview.
    if (!open || mode === "manual") return;
    const handle = setTimeout(async () => {
      try {
        const res = await fetch("/api/segments/preview", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ criteria }),
        });
        const data = await res.json();
        setCount(res.ok ? data.count : null);
      } catch {
        setCount(null);
      }
    }, 300);
    return () => clearTimeout(handle);
  }, [criteria, open, mode]);

  function update(i: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  async function save() {
    if (!name.trim()) {
      toast.error("Give the segment a name.");
      return;
    }
    if (mode === "dynamic" && !criteria.conditions.length) {
      toast.error("Add at least one condition.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/segments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          mode === "manual"
            ? { name, mode, category: "custom" }
            : { name, mode, criteria, category: "custom" },
        ),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Create failed");
      toast.success(`Created “${data.segment.name}”`);
      onOpenChange(false);
      router.push(`/segments/${data.segment.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Create failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={() => onOpenChange(false)} size="2xl">
      <ModalHeader
        title={mode === "manual" ? "New list" : "New segment"}
        description={
          mode === "manual"
            ? "A hand-picked list of contacts for precise targeting — members only change when you edit them."
            : "Combine conditions over computed metrics. Live count updates as you edit."
        }
        onClose={() => onOpenChange(false)}
      />
      <ModalBody>
        <div className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor="seg-name">Name</Label>
            <Input id="seg-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Lapsed serum buyers" />
          </div>

          {/* Segment type: dynamic (rules) vs manual (hand-picked). */}
          <div className="grid gap-1.5">
            <Label>Type</Label>
            <div className="grid grid-cols-2 gap-2">
              {([
                { v: "dynamic", title: "Smart segment", desc: "Auto-updates from rules you set" },
                { v: "manual", title: "List", desc: "Hand-picked — you add contacts yourself" },
              ] as const).map((o) => (
                <button
                  key={o.v}
                  type="button"
                  onClick={() => setMode(o.v)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                    mode === o.v ? "border-primary bg-primary/5 ring-1 ring-primary/30" : "hover:bg-muted/50",
                  )}
                >
                  <div className="text-sm font-medium">{o.title}</div>
                  <div className="text-xs text-muted-foreground">{o.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {mode === "manual" ? (
            <div className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              Create the list, then add contacts to it from its page with{" "}
              <span className="font-medium text-foreground">Add contacts</span>. Its members stay exactly who you add — rules never change them.
            </div>
          ) : (
          <>
          <div className="flex items-center gap-2 text-sm">
            <span>Match</span>
            <Select value={match} onValueChange={(v) => setMatch(v as "all" | "any")}>
              <SelectTrigger size="sm" className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">all</SelectItem>
                <SelectItem value="any">any</SelectItem>
              </SelectContent>
            </Select>
            <span>of the following</span>
          </div>

          <div className="space-y-2">
            {rows.map((row, i) => {
              const def = fieldDef(row.field);
              return (
                <div key={i} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                  <Select
                    value={row.field}
                    onValueChange={(v) => {
                      if (!v) return;
                      const d = fieldDef(v);
                      update(i, {
                        field: v,
                        op: d.kind === "enum" ? "eq" : d.kind === "product" ? "eq" : "gte",
                        value: d.kind === "enum" ? (d.options?.[0]?.value ?? "") : "",
                      });
                    }}
                  >
                    <SelectTrigger size="sm" className="w-[180px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {fieldChoices(row.field, storeOn).map((f) => (
                        <SelectItem key={f.value} value={f.value}>
                          {f.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {(def.kind === "product" || def.kind === "productCount") && (
                    <Select value={row.productId} onValueChange={(v) => update(i, { productId: v ?? "" })}>
                      <SelectTrigger size="sm" className="w-[170px]">
                        <SelectValue placeholder="product…" />
                      </SelectTrigger>
                      <SelectContent>
                        {products.map((p) => (
                          <SelectItem key={p.id} value={String(p.id)}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}

                  {def.kind === "window" && (
                    <>
                      <span className="text-xs text-muted-foreground">last</span>
                      <Input
                        type="number"
                        value={row.days}
                        onChange={(e) => update(i, { days: e.target.value })}
                        className="h-8.5 w-20"
                      />
                      <span className="text-xs text-muted-foreground">days</span>
                    </>
                  )}

                  {(def.kind === "number" || def.kind === "productCount" || def.kind === "window") && (
                    <Select value={row.op} onValueChange={(v) => update(i, { op: v as Comparator })}>
                      <SelectTrigger size="sm" className="w-20">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {NUM_OPS.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}

                  {def.kind === "enum" && (
                    <>
                      <Select value={row.op} onValueChange={(v) => update(i, { op: v as Comparator })}>
                        <SelectTrigger size="sm" className="w-24">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {ENUM_OPS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select value={row.value} onValueChange={(v) => update(i, { value: v ?? "" })}>
                        <SelectTrigger size="sm" className="w-[160px]">
                          <SelectValue placeholder="value…" />
                        </SelectTrigger>
                        <SelectContent>
                          {def.options?.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </>
                  )}

                  {(def.kind === "number" || def.kind === "productCount" || def.kind === "window") && (
                    <Input
                      type="number"
                      value={row.value}
                      onChange={(e) => update(i, { value: e.target.value })}
                      placeholder="value"
                      className="h-8.5 w-24"
                    />
                  )}

                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="ml-auto"
                    onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((_, idx) => idx !== i) : rs))}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              );
            })}
            <Button variant="outline" size="sm" onClick={() => setRows((rs) => [...rs, newRow(storeOn)])}>
              <PlusIcon /> Add condition
            </Button>
          </div>

          <div className="flex items-center gap-2 rounded-md bg-muted p-3 text-sm">
            <SparklesIcon className="size-4 text-muted-foreground" />
            <span className="font-medium tabular-nums">{count ?? "…"}</span>
            <span className="text-muted-foreground">customers match</span>
          </div>
          </>
          )}
        </div>
      </ModalBody>

      <ModalFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button onClick={save} disabled={saving}>
          {saving ? <LoaderCircleIcon className="animate-spin" /> : null}
          Create segment
        </Button>
      </ModalFooter>
    </Modal>
  );
}
