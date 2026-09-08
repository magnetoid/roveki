"use client";

import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EVENT_OPTIONS, LIFECYCLE_STAGES } from "./defaults";
import type { AutomationTrigger, AutomationEvent } from "@/lib/automation/types";

const inputCls = "h-9 rounded-md border bg-background px-2 text-sm";

export function TriggerPicker({
  value,
  onChange,
  segments,
}: {
  value: AutomationTrigger;
  onChange: (t: AutomationTrigger) => void;
  segments: { id: number; name: string; mode?: string | null }[];
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <span className="text-sm font-medium">When</span>
        <Select
          value={value.type}
          onValueChange={(v) => {
            if (v === "segment") onChange({ type: "segment", segmentId: segments[0]?.id });
            else if (v === "event") onChange({ type: "event", event: "reorder_due" });
            else if (v === "date") onChange({ type: "date", date: "first_order_anniversary", daysBefore: 0, reEnter: true });
            else onChange({ type: "manual" });
          }}
        >
          <SelectTrigger className="h-9 w-full sm:w-[240px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="segment">Customer matches a segment</SelectItem>
            <SelectItem value="event">A customer event happens</SelectItem>
            <SelectItem value="date">First-order anniversary arrives</SelectItem>
            <SelectItem value="manual">Manual / on-demand enrollment</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {value.type === "segment" ? (
        <div className="flex flex-col gap-2 pl-0 sm:flex-row sm:items-center sm:pl-4">
          <span className="text-sm text-muted-foreground">Audience</span>
          <Select
            value={value.segmentId ? String(value.segmentId) : ""}
            onValueChange={(v) => onChange({ ...value, segmentId: Number(v), criteria: undefined })}
          >
            <SelectTrigger className="h-9 w-full sm:w-[280px]">
              <SelectValue placeholder="Choose a list or segment…" />
            </SelectTrigger>
            <SelectContent>
              {segments.some((s) => s.mode === "manual") ? (
                <SelectGroup>
                  <SelectLabel>Lists (hand-picked)</SelectLabel>
                  {segments.filter((s) => s.mode === "manual").map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null}
              <SelectGroup>
                <SelectLabel>Smart segments</SelectLabel>
                {segments.filter((s) => s.mode !== "manual").map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {value.type === "event" ? (
        <div className="flex flex-col gap-2 pl-0 sm:flex-row sm:items-center sm:pl-4">
          <Select value={value.event} onValueChange={(v) => onChange({ type: "event", event: v as AutomationEvent })}>
            <SelectTrigger className="h-9 w-full sm:w-[240px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EVENT_OPTIONS.map((e) => (
                <SelectItem key={e.value} value={e.value}>
                  {e.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {value.event === "lifecycle_change" ? (
            <Select value={value.toStage ?? ""} onValueChange={(v) => onChange({ ...value, toStage: v ?? undefined })}>
              <SelectTrigger className="h-9 w-full sm:w-[160px]">
                <SelectValue placeholder="Stage…" />
              </SelectTrigger>
              <SelectContent>
                {LIFECYCLE_STAGES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          {value.event === "tag_added" ? (
            <input
              className={`${inputCls} w-full sm:w-[200px]`}
              placeholder="tag name"
              value={value.tag ?? ""}
              onChange={(e) => onChange({ ...value, tag: e.target.value })}
            />
          ) : null}
        </div>
      ) : null}

      {value.type === "date" ? (
        <div className="space-y-2 pl-0 sm:pl-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="text-sm text-muted-foreground">Enroll</span>
            <input
              type="number"
              min={0}
              max={30}
              className={`${inputCls} w-20`}
              value={value.daysBefore ?? 0}
              onChange={(e) => onChange({ ...value, daysBefore: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })}
            />
            <span className="text-sm text-muted-foreground">days before the anniversary (0 = on the day)</span>
          </div>
          <p className="text-sm text-muted-foreground">
            Enrolls customers whose FIRST order was at least a year ago, on (or just before) its anniversary — checked
            once a day. Leave re-entry on so it fires every year.
          </p>
        </div>
      ) : null}

      {value.type === "manual" ? (
        <p className="pl-4 text-sm text-muted-foreground">
          Customers are enrolled on demand from this page (or via the enroll API). No automatic matching.
        </p>
      ) : null}

      {value.type !== "manual" ? (
        <label className="flex items-center gap-2 pl-4 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={"reEnter" in value ? Boolean(value.reEnter) : false}
            onChange={(e) => onChange({ ...value, reEnter: e.target.checked } as AutomationTrigger)}
          />
          Allow customers who completed to re-enter
        </label>
      ) : null}
    </div>
  );
}
