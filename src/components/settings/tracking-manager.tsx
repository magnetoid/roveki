"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { LoaderCircleIcon, MousePointer2Icon, PencilLineIcon, PlusIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";

interface PopupView {
  id: number;
  name: string;
  enabled: boolean;
  trigger: string;
  triggerValue: number | null;
  title: string;
  body: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
}
interface Props {
  base: string;
  widgetKey: string | null;
  stats: { events: number; identified: number; visitors: number; last7: number };
  initialPopups: PopupView[];
}

const TRIGGERS = [
  { value: "time", label: "Time on page", unit: "seconds", hint: "Show after N seconds", def: "5" },
  { value: "scroll", label: "Scroll depth", unit: "%", hint: "Show after scrolling N% of the page", def: "50" },
  { value: "exit_intent", label: "Exit intent", unit: "", hint: "Show when the cursor moves to leave the tab", def: "" },
  { value: "nth_visit", label: "Nth visit", unit: "visit #", hint: "Show on the visitor's Nth visit", def: "2" },
  { value: "cart_value", label: "Cart value", unit: "£ ≥", hint: "Show when cart total ≥ £N (needs window.rovekiCartTotal)", def: "100" },
];
const triggerMeta = (v: string) => TRIGGERS.find((t) => t.value === v) ?? TRIGGERS[0];

function Card({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-5 shadow-sm">
      <h2 className="font-medium">{title}</h2>
      {desc ? <p className="mt-0.5 text-sm text-muted-foreground">{desc}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

interface Form {
  id?: number;
  name: string;
  enabled: boolean;
  trigger: string;
  triggerValue: string;
  title: string;
  body: string;
  ctaText: string;
  ctaUrl: string;
}
const EMPTY: Form = { name: "", enabled: true, trigger: "time", triggerValue: "5", title: "", body: "", ctaText: "", ctaUrl: "" };

export function TrackingManager({ base, widgetKey, stats, initialPopups }: Props) {
  const [popups, setPopups] = useState<PopupView[]>(initialPopups);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<PopupView | null>(null);

  const snippet = `<script src="${base}/api/track/embed" data-key="${widgetKey ?? "YOUR_SITE_KEY"}" async></script>`;

  function openNew() {
    setForm({ ...EMPTY });
  }
  function openEdit(p: PopupView) {
    setForm({
      id: p.id,
      name: p.name,
      enabled: p.enabled,
      trigger: p.trigger,
      triggerValue: p.triggerValue != null ? String(p.triggerValue) : "",
      title: p.title,
      body: p.body ?? "",
      ctaText: p.ctaText ?? "",
      ctaUrl: p.ctaUrl ?? "",
    });
  }

  async function save() {
    if (!form) return;
    if (!form.name.trim() || !form.title.trim()) return toast.error("Name and title are required");
    setSaving(true);
    try {
      const isEdit = form.id != null;
      const payload = {
        name: form.name,
        enabled: form.enabled,
        trigger: form.trigger,
        triggerValue: form.trigger === "exit_intent" || form.triggerValue === "" ? null : Number(form.triggerValue),
        title: form.title,
        body: form.body || null,
        ctaText: form.ctaText || null,
        ctaUrl: form.ctaUrl || null,
      };
      const res = await fetch(isEdit ? `/api/popups/${form.id}` : "/api/popups", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Save failed");
      setPopups((prev) => (isEdit ? prev.map((p) => (p.id === d.popup.id ? toView(d.popup) : p)) : [toView(d.popup), ...prev]));
      toast.success(isEdit ? "Popup updated" : "Popup created");
      setForm(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function toggle(p: PopupView) {
    try {
      const res = await fetch(`/api/popups/${p.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !p.enabled }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Failed");
      setPopups((prev) => prev.map((x) => (x.id === p.id ? toView(d.popup) : x)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    }
  }

  async function remove(p: PopupView) {
    try {
      const res = await fetch(`/api/popups/${p.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error ?? "Delete failed");
      setPopups((prev) => prev.filter((x) => x.id !== p.id));
      toast.success("Popup deleted");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  }

  const tm = form ? triggerMeta(form.trigger) : null;

  return (
    <div className="space-y-5">
      {/* stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Events", value: stats.events },
          { label: "Last 7 days", value: stats.last7 },
          { label: "Visitors", value: stats.visitors },
          { label: "Linked to a customer", value: stats.identified },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border bg-card p-4 shadow-sm">
            <div className="text-sm text-muted-foreground">{s.label}</div>
            <div className="mt-1 text-xl leading-none font-semibold tracking-tight tabular-nums">{formatNumber(s.value)}</div>
          </div>
        ))}
      </div>

      {/* install */}
      <Card
        title="Install the tracking snippet"
        desc="Add once to every page of your website (theme header / Google Tag Manager). It captures page views, product views, add-to-cart and checkout, and links identified visitors to their CRM contact. Add it before the Web Push snippet."
      >
        {widgetKey ? null : (
          <div className="mb-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
            <span>
              No site key set yet — set the <strong>chat / site key</strong> in{" "}
              <Link href="/settings/connectors" className="underline">
                Connections &amp; Channels
              </Link>{" "}
              and it will fill in here.
            </span>
          </div>
        )}
        <div className="relative">
          <pre className="overflow-x-auto rounded-md border bg-muted/50 p-3 pr-20 text-xs">
            <code>{snippet}</code>
          </pre>
          <div className="absolute right-2 top-2">
            <CopyButton text={snippet} />
          </div>
        </div>
      </Card>

      {/* popups */}
      <Card title="On-site popups" desc="Create campaigns the snippet renders by trigger — time on page, scroll depth, exit intent, Nth visit or cart value. Toggle one on to make it live.">
        <div className="mb-3 flex justify-end">
          <Button size="sm" onClick={openNew}>
            <PlusIcon className="size-4" /> New popup
          </Button>
        </div>
        {popups.length === 0 ? (
          <div className="rounded-xl border border-dashed bg-muted/20 p-8 text-center text-sm text-muted-foreground">
            No popups yet. Create one — it stays off until you toggle it live.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {popups.map((p) => {
              const meta = triggerMeta(p.trigger);
              return (
                <div key={p.id} className={cn("rounded-xl border bg-card p-4 shadow-sm", !p.enabled && "opacity-70")}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{p.name}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="rounded bg-sky-100 px-1.5 py-0.5 font-medium text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                          {meta.label}
                          {p.triggerValue != null && meta.unit ? ` · ${p.triggerValue}${meta.unit === "%" ? "%" : ` ${meta.unit}`}` : ""}
                        </span>
                        <span className={cn("rounded px-1.5 py-0.5 font-medium", p.enabled ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
                          {p.enabled ? "Live" : "Off"}
                        </span>
                      </div>
                    </div>
                    <button
                      onClick={() => toggle(p)}
                      title={p.enabled ? "Live — click to pause" : "Off — click to go live"}
                      className={cn("mt-0.5 h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors", p.enabled ? "bg-primary" : "bg-muted")}
                    >
                      <span className={cn("block size-4 rounded-full bg-background transition-transform", p.enabled && "translate-x-4")} />
                    </button>
                  </div>
                  <div className="mt-2 text-sm font-medium">{p.title}</div>
                  {p.body ? <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{p.body}</p> : null}
                  {p.ctaText ? (
                    <div className="mt-1.5 inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-0.5 text-xs text-primary">
                      <MousePointer2Icon className="size-3" /> {p.ctaText}
                    </div>
                  ) : null}
                  <div className="mt-3 flex items-center gap-1 border-t pt-2">
                    <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => openEdit(p)}>
                      <PencilLineIcon className="size-3.5" /> Edit
                    </Button>
                    <Button variant="ghost" size="sm" className="ml-auto h-7 gap-1 px-2 text-xs text-rose-600 hover:text-rose-700" onClick={() => setDeleting(p)}>
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* editor */}
      {form && tm ? (
        <Modal open onClose={() => setForm(null)} size="4xl" closeOnBackdrop={false} closeOnEscape={false}>
          <ModalHeader title={form.id ? "Edit popup" : "New popup"} onClose={() => setForm(null)} />
          <ModalBody className="space-y-3">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Internal name</label>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Free shipping over £150"
                  className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Trigger</label>
                  <select
                    value={form.trigger}
                    onChange={(e) => {
                      const meta = triggerMeta(e.target.value);
                      setForm({ ...form, trigger: e.target.value, triggerValue: meta.def });
                    }}
                    className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {TRIGGERS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                {tm.unit ? (
                  <div>
                    <label className="text-xs font-medium text-muted-foreground">{tm.unit}</label>
                    <input
                      type="number"
                      value={form.triggerValue}
                      onChange={(e) => setForm({ ...form, triggerValue: e.target.value })}
                      className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </div>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">{tm.hint}</p>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Headline</label>
                <input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g. Get 10% off your first order"
                  className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Body (optional)</label>
                <textarea
                  value={form.body}
                  onChange={(e) => setForm({ ...form, body: e.target.value })}
                  rows={3}
                  className="mt-1 w-full resize-y rounded-lg border bg-background p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Button text (optional)</label>
                  <input
                    value={form.ctaText}
                    onChange={(e) => setForm({ ...form, ctaText: e.target.value })}
                    placeholder="Shop now"
                    className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Button URL</label>
                  <input
                    value={form.ctaUrl}
                    onChange={(e) => setForm({ ...form, ctaUrl: e.target.value })}
                    placeholder="https://yourstore.com/shop"
                    className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} className="size-4" />
                Live (show on the site immediately)
              </label>
          </ModalBody>
          <ModalFooter>
            <Button variant="outline" onClick={() => setForm(null)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : null} {form.id ? "Save changes" : "Create popup"}
            </Button>
          </ModalFooter>
        </Modal>
      ) : null}

      {/* delete confirmation */}
      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete popup “${deleting.name}”?` : ""}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (deleting) await remove(deleting);
        }}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function toView(p: {
  id: number;
  name: string;
  enabled: boolean;
  trigger: string;
  triggerValue: string | number | null;
  title: string;
  body: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
}): PopupView {
  return { ...p, triggerValue: p.triggerValue != null ? Number(p.triggerValue) : null };
}
