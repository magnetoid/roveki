"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CONDITION_FIELDS, OP_OPTIONS } from "./defaults";
import type { SegmentCriteria, Condition, ConditionField, Comparator } from "@/lib/segments/types";

const inputCls = "h-9 rounded-lg border bg-background px-2 text-sm";

/** Edit a single-condition criteria (one group). Enough for automation branching.
 * `stacked` forces a single-column layout for narrow containers (canvas drawer). */
export function ConditionEditor({
  value,
  onChange,
  stacked = false,
}: {
  value: SegmentCriteria;
  onChange: (c: SegmentCriteria) => void;
  stacked?: boolean;
}) {
  const cond: Condition = value.conditions?.[0] ?? { field: "lifecycleStage", op: "eq", value: "" };
  const fieldDef = CONDITION_FIELDS.find((f) => f.value === cond.field) ?? CONDITION_FIELDS[0];
  const w = (cls: string) => (stacked ? "h-9 w-full" : `h-9 w-full ${cls}`);

  function set(patch: Partial<Condition>) {
    onChange({ match: "all", conditions: [{ ...cond, ...patch }] });
  }

  return (
    <div className={stacked ? "flex flex-col gap-2" : "flex flex-col gap-2 sm:flex-row sm:items-center"}>
      <Select
        value={cond.field}
        onValueChange={(v) => {
          const def = CONDITION_FIELDS.find((f) => f.value === v);
          // Reset value/op sensibly when switching field kinds.
          if (def?.kind === "tag") set({ field: v as ConditionField, op: "eq", tag: "", value: undefined });
          else set({ field: v as ConditionField, value: "", tag: undefined });
        }}
      >
        <SelectTrigger className={w("sm:w-[200px]")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CONDITION_FIELDS.map((f) => (
            <SelectItem key={f.value} value={f.value}>
              {f.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {fieldDef.kind === "tag" ? (
        <input
          className={`${inputCls} ${stacked ? "w-full" : "flex-1"}`}
          placeholder="tag name"
          value={cond.tag ?? ""}
          onChange={(e) => set({ tag: e.target.value })}
        />
      ) : (
        <>
          <Select value={cond.op} onValueChange={(v) => set({ op: v as Comparator })}>
            <SelectTrigger className={w("sm:w-[90px]")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {OP_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <input
            className={`${inputCls} ${stacked ? "w-full" : "flex-1"}`}
            placeholder="value"
            type={fieldDef.kind === "num" ? "number" : "text"}
            value={cond.value == null ? "" : String(cond.value)}
            onChange={(e) => set({ value: fieldDef.kind === "num" ? Number(e.target.value) : e.target.value })}
          />
        </>
      )}
    </div>
  );
}
