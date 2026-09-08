"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiDeleteBinLine, RiFileCopyLine, RiLayoutLeftLine, RiLoader4Line, RiLoopLeftLine, RiMailLine, RiPaletteLine, RiPencilLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { RichTextEditor, type RichTextHandle } from "@/components/ui/rich-text-editor";
import { RichText } from "@/components/ui/rich-text";
import { cn } from "@/lib/utils";
import { channelMeta } from "@/lib/channels";
import { htmlToText } from "@/lib/html";
import {
  TEMPLATE_CHANNELS,
  TEMPLATE_VARIABLES,
  channelLabel,
  renderTemplate,
} from "@/lib/messaging/templates";
import type { MessageTemplateRow } from "@/db/schema";

type Row = MessageTemplateRow;

const TABS = [
  { value: "all", label: "All" },
  { value: "email", label: "Email" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "telegram", label: "Telegram" },
  { value: "any", label: "Any" },
];

interface FormState {
  id?: number;
  name: string;
  channel: string;
  category: string;
  subject: string;
  body: string;
  /** "plain" edits inline here; "html" is designed in the full-screen GrapesJS editor. */
  format: string;
  enabled: boolean;
}
const EMPTY: FormState = { name: "", channel: "email", category: "", subject: "", body: "", format: "plain", enabled: true };
const SAMPLE = { name: "Dr Smith", clinic: "Bonnie Aesthetics", product: "Prodermis" };

export function TemplatesManager({ initial }: { initial: Row[] }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(initial);
  const [tab, setTab] = useState("all");
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const editorRef = useRef<RichTextHandle | null>(null);

  // Email + "any" templates get the rich-text editor; SMS/WhatsApp/Telegram stay plain.
  const richBody = form?.channel === "email" || form?.channel === "any";

  function insertVar(v: string) {
    if (!form) return;
    if (richBody && editorRef.current) {
      editorRef.current.insertText(`{${v}}`);
    } else {
      setForm({ ...form, body: `${form.body}{${v}}` });
    }
  }

  const filtered = tab === "all" ? rows : rows.filter((r) => r.channel === tab);
  const counts = (v: string) => (v === "all" ? rows.length : rows.filter((r) => r.channel === v).length);

  function openNew() {
    setForm({ ...EMPTY, channel: tab === "all" ? "email" : tab });
  }
  /** Start an HTML/newsletter template — its content is built in the drag-drop
   * designer, so the modal only collects the name/subject, then routes there. */
  function openNewHtml() {
    setForm({ ...EMPTY, channel: "email", format: "html", body: "<p></p>" });
  }
  function openEdit(r: Row) {
    // HTML templates are edited in the full-screen designer, not this modal.
    if (r.format === "html") {
      router.push(`/settings/templates/${r.id}/design`);
      return;
    }
    setForm({ id: r.id, name: r.name, channel: r.channel, category: r.category ?? "", subject: r.subject ?? "", body: r.body, format: r.format ?? "plain", enabled: r.enabled });
  }

  async function save() {
    if (!form) return;
    const isHtml = form.format === "html";
    if (!form.name.trim()) return toast.error("Give the template a name");
    if (!isHtml && !form.body.trim()) return toast.error("Name and message body are required");
    setSaving(true);
    try {
      const isEdit = form.id != null;
      const res = await fetch(isEdit ? `/api/templates/${form.id}` : "/api/templates", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          channel: form.channel,
          category: form.category || null,
          subject: form.channel === "email" || form.channel === "any" ? form.subject || null : null,
          body: form.body,
          format: form.format,
          enabled: form.enabled,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Save failed");
      setRows((prev) => (isEdit ? prev.map((r) => (r.id === d.template.id ? d.template : r)) : [...prev, d.template]));
      setForm(null);
      // A brand-new HTML template has no content yet — jump straight into the designer.
      if (isHtml && !isEdit) {
        router.push(`/settings/templates/${d.template.id}/design`);
        return;
      }
      toast.success(isEdit ? "Template updated" : "Template created");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function remove(r: Row) {
    try {
      const res = await fetch(`/api/templates/${r.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error ?? "Delete failed");
      setRows((prev) => prev.filter((x) => x.id !== r.id));
      toast.success("Template deleted");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  }

  async function toggle(r: Row) {
    try {
      const res = await fetch(`/api/templates/${r.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !r.enabled }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Update failed");
      setRows((prev) => prev.map((x) => (x.id === r.id ? d.template : x)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    }
  }

  async function restoreDefaults() {
    setSeeding(true);
    try {
      const res = await fetch("/api/templates/seed", { method: "POST" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Restore failed");
      const list = await (await fetch("/api/templates")).json();
      setRows(list.templates ?? []);
      toast.success(d.inserted ? `Restored ${d.inserted} default${d.inserted === 1 ? "" : "s"}` : "Defaults already present");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Restore failed");
    } finally {
      setSeeding(false);
    }
  }

  async function copyBody(r: Row) {
    try {
      await navigator.clipboard.writeText(htmlToText(r.body));
      toast.success("Copied to clipboard");
    } catch {
      toast.error("Copy failed");
    }
  }

  return (
    <div className="space-y-4">
      {/* toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1">
          {TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => setTab(t.value)}
              className={cn(
                "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                tab === t.value ? "border-primary bg-primary/5 text-foreground" : "border-border text-muted-foreground hover:bg-muted/50",
              )}
            >
              {t.label} <span className="text-muted-foreground">{counts(t.value)}</span>
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={restoreDefaults} disabled={seeding}>
            {seeding ? <RiLoader4Line className="size-4 animate-spin" /> : <RiLoopLeftLine className="size-4" />} Restore defaults
          </Button>
          <Button variant="outline" size="sm" onClick={openNewHtml}>
            <RiLayoutLeftLine className="size-4" /> New HTML email
          </Button>
          <Button size="sm" onClick={openNew}>
            <RiAddLine className="size-4" /> New template
          </Button>
        </div>
      </div>

      {/* list */}
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-card p-10 text-center text-sm text-muted-foreground">
          No templates here yet. Create one or restore the built-in defaults.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((r) => (
            <div key={r.id} className={cn("flex flex-col rounded-lg border bg-card p-4 shadow-sm", !r.enabled && "opacity-60")}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-medium">{r.name}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", channelMeta(r.channel).badge)}>
                      {channelLabel(r.channel)}
                    </span>
                    {r.format === "html" ? (
                      <span className="inline-flex items-center gap-1 rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                        <RiLayoutLeftLine className="size-3" /> HTML
                      </span>
                    ) : null}
                    {r.category ? <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{r.category}</span> : null}
                  </div>
                </div>
                <button
                  onClick={() => toggle(r)}
                  title={r.enabled ? "Enabled — click to disable" : "Disabled — click to enable"}
                  className={cn("mt-0.5 h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors", r.enabled ? "bg-primary" : "bg-muted")}
                >
                  <span className={cn("block size-4 rounded-full bg-background transition-transform", r.enabled && "translate-x-4")} />
                </button>
              </div>

              {r.subject ? (
                <div className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                  <RiMailLine className="size-3" /> <span className="truncate">{r.subject}</span>
                </div>
              ) : null}
              <p className="mt-2 line-clamp-3 flex-1 whitespace-pre-wrap text-sm text-muted-foreground">{htmlToText(r.body)}</p>

              <div className="mt-3 flex items-center gap-1 border-t pt-2">
                <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => openEdit(r)}>
                  {r.format === "html" ? (
                    <>
                      <RiPaletteLine className="size-3.5" /> Design
                    </>
                  ) : (
                    <>
                      <RiPencilLine className="size-3.5" /> Edit
                    </>
                  )}
                </Button>
                <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => copyBody(r)}>
                  <RiFileCopyLine className="size-3.5" /> Copy
                </Button>
                <Button variant="ghost" size="sm" className="ml-auto h-7 gap-1 px-2 text-xs text-rose-600 hover:text-rose-700" onClick={() => setDeleting(r)}>
                  <RiDeleteBinLine className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* editor modal */}
      {form ? (
        <Modal open onClose={() => setForm(null)} size="4xl" closeOnBackdrop={false} closeOnEscape={false}>
          <ModalHeader title={form.format === "html" ? "New HTML email" : form.id ? "Edit template" : "New template"} onClose={() => setForm(null)} />

          <ModalBody className="space-y-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Name</label>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Reorder reminder"
                  className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <div className="flex flex-wrap items-end gap-3">
                {form.format !== "html" ? (
                  <div>
                    <label className="text-xs font-medium text-muted-foreground">Channel</label>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {TEMPLATE_CHANNELS.map((ch) => (
                        <button
                          key={ch.value}
                          onClick={() => setForm({ ...form, channel: ch.value })}
                          className={cn(
                            "rounded-md border px-2.5 py-1 text-xs",
                            form.channel === ch.value ? "border-primary bg-primary/5 font-medium" : "border-border text-muted-foreground hover:bg-muted/50",
                          )}
                        >
                          {ch.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                <div className="flex-1">
                  <label className="text-xs font-medium text-muted-foreground">Category (optional)</label>
                  <input
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    placeholder="e.g. Retention"
                    className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
              </div>

              {form.channel === "email" || form.channel === "any" ? (
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Subject (email)</label>
                  <input
                    value={form.subject}
                    onChange={(e) => setForm({ ...form, subject: e.target.value })}
                    placeholder="e.g. A quick idea for {clinic}"
                    className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
              ) : null}

              {form.format === "html" ? (
                <div className="flex items-start gap-2 rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
                  <RiPaletteLine className="mt-0.5 size-4 shrink-0 text-violet-500" />
                  <span>
                    You&rsquo;ll build the email in the drag-drop designer next — headings, images, buttons and
                    columns, with <code className="rounded bg-muted px-1 py-0.5 text-xs">{"{first_name}"}</code>-style
                    personalization. Give it a name and subject here to get started.
                  </span>
                </div>
              ) : (
              <div>
                <label className="text-xs font-medium text-muted-foreground">Message</label>
                {richBody ? (
                  <RichTextEditor
                    value={form.body}
                    onChange={(html) => setForm((f) => (f ? { ...f, body: html } : f))}
                    onReady={(e) => (editorRef.current = e)}
                    placeholder="Hi {name}, …"
                    className="mt-1"
                    minHeight="7rem"
                  />
                ) : (
                  <textarea
                    value={form.body}
                    onChange={(e) => setForm({ ...form, body: e.target.value })}
                    rows={6}
                    placeholder="Hi {name}, …"
                    className="mt-1 w-full resize-y rounded-md border bg-background p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                )}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">Insert:</span>
                  {TEMPLATE_VARIABLES.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => insertVar(v)}
                      className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px] hover:bg-muted"
                    >
                      {"{"}{v}{"}"}
                    </button>
                  ))}
                </div>
                {form.body.trim() ? (
                  <div className="mt-2 rounded-md bg-muted/40 p-2 text-xs text-muted-foreground">
                    <span className="font-medium">Preview:</span>{" "}
                    {richBody ? (
                      <RichText html={renderTemplate(form.body, SAMPLE)} className="mt-1" />
                    ) : (
                      renderTemplate(form.body, SAMPLE)
                    )}
                  </div>
                ) : null}
              </div>
              )}

              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} className="size-4" />
                Enabled (shown in the composer)
              </label>
          </ModalBody>

          <ModalFooter>
            <Button variant="outline" onClick={() => setForm(null)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? <RiLoader4Line className="size-4 animate-spin" /> : null}{" "}
              {form.format === "html" && !form.id ? "Create & design →" : form.id ? "Save changes" : "Create template"}
            </Button>
          </ModalFooter>
        </Modal>
      ) : null}

      {/* delete confirmation */}
      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete “${deleting.name}”?` : ""}
        description="This can't be undone."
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
