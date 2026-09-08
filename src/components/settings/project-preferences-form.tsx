"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiBuilding2Line, RiGlobalLine, RiCalendar2Line, RiTimeLine, RiLoader4Line, RiSaveLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { ProjectPreferences } from "@/lib/crm/project-preferences";

const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";

const TIMEZONES = ["Europe/London", "Europe/Dublin", "UTC", "Europe/Paris", "Europe/Madrid", "America/New_York", "America/Los_Angeles"];
const DATE_FORMATS = [
  { value: "dd/MM/yyyy", label: "31/12/2026 (DD/MM/YYYY)" },
  { value: "MM/dd/yyyy", label: "12/31/2026 (MM/DD/YYYY)" },
  { value: "yyyy-MM-dd", label: "2026-12-31 (ISO)" },
  { value: "d MMM yyyy", label: "31 Dec 2026" },
];
const CURRENCIES = ["GBP", "EUR", "USD"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_LABELS = [
  { d: 1, label: "Mon" },
  { d: 2, label: "Tue" },
  { d: 3, label: "Wed" },
  { d: 4, label: "Thu" },
  { d: 5, label: "Fri" },
  { d: 6, label: "Sat" },
  { d: 0, label: "Sun" },
];

export function ProjectPreferencesForm({ initial }: { initial: ProjectPreferences }) {
  const router = useRouter();
  const [p, setP] = useState<ProjectPreferences>(initial);
  const [saving, setSaving] = useState(false);

  function set<K extends keyof ProjectPreferences>(key: K, value: ProjectPreferences[K]) {
    setP((prev) => ({ ...prev, [key]: value }));
  }
  function toggleDay(d: number) {
    setP((prev) => ({
      ...prev,
      workingDays: prev.workingDays.includes(d) ? prev.workingDays.filter((x) => x !== d) : [...prev.workingDays, d].sort(),
    }));
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/project", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(p),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? "Save failed");
      }
      toast.success("Project preferences saved");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Organisation */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <RiBuilding2Line className="size-4 text-primary" /> Organisation
          </CardTitle>
          <CardDescription>Company identity used across the CRM and in outbound communications.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Company name">
            <Input value={p.companyName} onChange={(e) => set("companyName", e.target.value)} placeholder="Dermadirect" />
          </Field>
          <Field label="Legal / trading name">
            <Input value={p.legalName} onChange={(e) => set("legalName", e.target.value)} placeholder="Dermadirect Ltd" />
          </Field>
          <Field label="Support email">
            <Input type="email" value={p.supportEmail} onChange={(e) => set("supportEmail", e.target.value)} placeholder="info@dermadirect.co.uk" />
          </Field>
          <Field label="Support phone">
            <Input value={p.supportPhone} onChange={(e) => set("supportPhone", e.target.value)} placeholder="+44 …" />
          </Field>
          <Field label="Website">
            <Input value={p.websiteUrl} onChange={(e) => set("websiteUrl", e.target.value)} placeholder="https://dermadirect.co.uk" />
          </Field>
          <Field label="Sender name (outbound messages)">
            <Input value={p.senderName} onChange={(e) => set("senderName", e.target.value)} placeholder="Dermadirect" />
          </Field>
          <Field label="VAT number">
            <Input value={p.vatNumber} onChange={(e) => set("vatNumber", e.target.value)} placeholder="GB123456789" />
          </Field>
          <Field label="Company registration no.">
            <Input value={p.companyNumber} onChange={(e) => set("companyNumber", e.target.value)} placeholder="12345678" />
          </Field>
          <Field label="Registered address" className="sm:col-span-2">
            <textarea
              rows={2}
              value={p.address}
              onChange={(e) => set("address", e.target.value)}
              placeholder="Unit 1, Example Park, London"
              className="resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>
        </CardContent>
      </Card>

      {/* Regional & format */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <RiGlobalLine className="size-4 text-primary" /> Regional & format
          </CardTitle>
          <CardDescription>Currency, timezone, date format and VAT used for display and scheduling.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Display currency">
            <select className={selectCls} value={p.currency} onChange={(e) => set("currency", e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Money decimals">
            <select
              className={selectCls}
              value={p.moneyDecimals ? "1" : "0"}
              onChange={(e) => set("moneyDecimals", e.target.value === "1")}
            >
              <option value="1">Show pennies — £1,234.56</option>
              <option value="0">Whole numbers — £1,235</option>
            </select>
          </Field>
          <Field label="Timezone">
            <select className={selectCls} value={p.timezone} onChange={(e) => set("timezone", e.target.value)}>
              {TIMEZONES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="Date format">
            <select className={selectCls} value={p.dateFormat} onChange={(e) => set("dateFormat", e.target.value)}>
              {DATE_FORMATS.map((d) => (
                <option key={d.value} value={d.value}>{d.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Week starts on">
            <select className={selectCls} value={String(p.weekStartsOn)} onChange={(e) => set("weekStartsOn", e.target.value === "0" ? 0 : 1)}>
              <option value="1">Monday</option>
              <option value="0">Sunday</option>
            </select>
          </Field>
          <Field label="Default VAT rate (%)">
            <Input type="number" min="0" max="100" step="0.5" value={p.vatRate} onChange={(e) => set("vatRate", Number(e.target.value))} className="w-32" />
          </Field>
        </CardContent>
      </Card>

      {/* Fiscal year */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <RiCalendar2Line className="size-4 text-primary" /> Fiscal year
          </CardTitle>
          <CardDescription>The month your financial year begins (UK tax year starts in April).</CardDescription>
        </CardHeader>
        <CardContent>
          <Field label="Fiscal year starts">
            <select
              className={selectCls}
              value={String(p.fiscalYearStartMonth)}
              onChange={(e) => set("fiscalYearStartMonth", Number(e.target.value))}
            >
              {MONTHS.map((m, i) => (
                <option key={m} value={String(i + 1)}>{m}</option>
              ))}
            </select>
          </Field>
        </CardContent>
      </Card>

      {/* Business hours */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <RiTimeLine className="size-4 text-primary" /> Business hours & defaults
          </CardTitle>
          <CardDescription>Working days, opening hours and the default follow-up window for new tasks.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field label="Working days">
            <div className="flex flex-wrap gap-1.5">
              {DAY_LABELS.map(({ d, label }) => {
                const on = p.workingDays.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => toggleDay(d)}
                    className={`rounded-md border px-2.5 py-1 text-sm transition-colors ${on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Opens">
              <Input type="time" value={p.businessHoursStart} onChange={(e) => set("businessHoursStart", e.target.value)} className="w-36" />
            </Field>
            <Field label="Closes">
              <Input type="time" value={p.businessHoursEnd} onChange={(e) => set("businessHoursEnd", e.target.value)} className="w-36" />
            </Field>
            <Field label="Default task due (days)">
              <Input type="number" min="0" value={p.defaultTaskDueDays} onChange={(e) => set("defaultTaskDueDays", Number(e.target.value))} className="w-36" />
            </Field>
          </div>

          <div className="space-y-3 rounded-lg border p-3">
            <label className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">Automation quiet hours</span>
              <Switch
                checked={p.quietHours.enabled}
                onCheckedChange={(v) => set("quietHours", { ...p.quietHours, enabled: v })}
              />
            </label>
            <p className="text-xs text-muted-foreground">
              Automated messages never send inside this window (project timezone) — a due send waits for the window to
              open. Approval drafts still queue, and one-off campaigns aren&rsquo;t affected.
            </p>
            {p.quietHours.enabled ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="No sends from">
                  <Input
                    type="time"
                    value={p.quietHours.start}
                    onChange={(e) => set("quietHours", { ...p.quietHours, start: e.target.value })}
                    className="w-36"
                  />
                </Field>
                <Field label="Until">
                  <Input
                    type="time"
                    value={p.quietHours.end}
                    onChange={(e) => set("quietHours", { ...p.quietHours, end: e.target.value })}
                    className="w-36"
                  />
                </Field>
              </div>
            ) : null}
          </div>

          <div className="space-y-3 rounded-lg border p-3">
            <label className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">Automation frequency cap</span>
              <Switch
                checked={p.frequencyCap.enabled}
                onCheckedChange={(v) => set("frequencyCap", { ...p.frequencyCap, enabled: v })}
              />
            </label>
            <p className="text-xs text-muted-foreground">
              At most this many automated messages per contact in the rolling window, across all automations. A capped
              send is skipped and the flow moves on — nothing is delayed. Individual automations can opt out
              (&ldquo;Ignore frequency cap&rdquo; in their Overview tab); one-off campaigns aren&rsquo;t affected.
            </p>
            {p.frequencyCap.enabled ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Max messages">
                  <Input
                    type="number"
                    min="1"
                    max="20"
                    value={p.frequencyCap.maxSends}
                    onChange={(e) => set("frequencyCap", { ...p.frequencyCap, maxSends: Number(e.target.value) })}
                    className="w-36"
                  />
                </Field>
                <Field label="Per rolling days">
                  <Input
                    type="number"
                    min="1"
                    max="90"
                    value={p.frequencyCap.periodDays}
                    onChange={(e) => set("frequencyCap", { ...p.frequencyCap, periodDays: Number(e.target.value) })}
                    className="w-36"
                  />
                </Field>
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={save} disabled={saving} className="gap-1">
          {saving ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSaveLine className="size-4" />} Save preferences
        </Button>
      </div>
    </div>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`grid gap-1.5 ${className ?? ""}`}>
      <Label>{label}</Label>
      {children}
    </div>
  );
}
