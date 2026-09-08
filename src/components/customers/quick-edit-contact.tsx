"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiEdit2Line, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { LogCallButton } from "@/components/customers/log-call-button";
import { CUSTOMER_TYPES, ACCOUNT_STATUSES, DEAL_STAGES, dealStageLabel } from "@/lib/crm/constants";

const inputCls =
  "mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

export type QuickEditInitial = {
  firstName: string;
  lastName: string;
  email: string;
  /** CRM-created contacts get an editable name; Woo-sourced identity is rebuilt
   * from order billing on every sync, so those stay read-only. */
  nameEditable: boolean;
  company: string;
  phone: string;
  whatsapp: string;
  agreedPricing: string;
  customerType: string;
  accountStatusOverride: string;
  pipelineStage: string;
  /** Team-added practitioner types beyond the built-ins (for the type dropdown). */
  customCustomerTypes: string[];
};

/** Fetch the modal's pre-fill from the server so a save never wipes values the
 * caller didn't have on hand — the ONE source of truth for both triggers. */
async function fetchInitial(customerKey: string): Promise<QuickEditInitial> {
  const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/profile`, { cache: "no-store" });
  if (!res.ok) throw new Error("Couldn't load this contact");
  const d = (await res.json()) as Partial<QuickEditInitial>;
  return {
    firstName: d.firstName ?? "",
    lastName: d.lastName ?? "",
    email: d.email ?? "",
    nameEditable: Boolean(d.nameEditable),
    company: d.company ?? "",
    phone: d.phone ?? "",
    whatsapp: d.whatsapp ?? "",
    agreedPricing: d.agreedPricing ?? "",
    customerType: d.customerType ?? "",
    accountStatusOverride: d.accountStatusOverride ?? "",
    pipelineStage: d.pipelineStage ?? "",
    customCustomerTypes: Array.isArray(d.customCustomerTypes) ? d.customCustomerTypes : [],
  };
}

/**
 * The quick-edit modal itself (controlled). Leads with the CONTACT — their own
 * name (editable for CRM-created contacts) and email — then the CRM-owned
 * fields: company, phone, WhatsApp, agreed pricing, customer type, account
 * status and pipeline stage. Saves in one PATCH to /api/customers/[key]/profile.
 */
export function QuickEditContactModal({
  customerKey,
  name,
  initial,
  onClose,
  onSaved,
}: {
  customerKey: string;
  name: string;
  initial: QuickEditInitial;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<QuickEditInitial>(initial);
  const [note, setNote] = useState("");

  function field<K extends keyof QuickEditInitial>(k: K, v: string) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // Name only when it's actually editable — the server refuses Woo-sourced
          // names, and we don't want a company-only save to trip over that.
          ...(initial.nameEditable
            ? { firstName: form.firstName.trim() || null, lastName: form.lastName.trim() || null }
            : {}),
          company: form.company.trim() || null,
          phone: form.phone.trim() || null,
          whatsapp: form.whatsapp.trim() || null,
          agreedPricing: form.agreedPricing.trim() || null,
          customerType: form.customerType || null,
          accountStatusOverride: form.accountStatusOverride || null,
          pipelineStage: form.pipelineStage || null,
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Save failed");
      // A note is optional — post it only when written, so it appears in the
      // contact's timeline alongside the profile edit.
      const noteBody = note.trim();
      if (noteBody) {
        const nres = await fetch(`/api/customers/${encodeURIComponent(customerKey)}/notes`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: noteBody, type: "note" }),
        });
        if (!nres.ok) throw new Error("Contact saved, but the note failed");
      }
      toast.success(noteBody ? "Contact updated · note added" : "Contact updated");
      onClose();
      if (onSaved) onSaved();
      else router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={() => (saving ? null : onClose())} size="lg" closeOnBackdrop={!saving}>
      {/* No onClose: it inherits the Modal's, which refuses while `saving`. It
          used to pass the raw one, so the backdrop and Escape were blocked
          mid-save and the X next to the title closed anyway. */}
      <ModalHeader title="Quick edit contact" description={name} />
      <ModalBody className="space-y-4">
        {/* The contact themself, first — this modal is about the PERSON; the
            company is one attribute of them, not the headline. */}
        <div className="rounded-lg border bg-muted/20 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-muted-foreground">First name</label>
              {initial.nameEditable ? (
                <input value={form.firstName} onChange={(e) => field("firstName", e.target.value)} className={inputCls} placeholder="e.g. Sarah" />
              ) : (
                <div className="mt-1 rounded-md border bg-muted/40 px-3 py-2 text-sm">{form.firstName || "—"}</div>
              )}
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Last name</label>
              {initial.nameEditable ? (
                <input value={form.lastName} onChange={(e) => field("lastName", e.target.value)} className={inputCls} placeholder="e.g. Doyle" />
              ) : (
                <div className="mt-1 rounded-md border bg-muted/40 px-3 py-2 text-sm">{form.lastName || "—"}</div>
              )}
            </div>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {form.email ? <span className="font-medium">{form.email}</span> : null}
            {form.email ? " · " : ""}
            {initial.nameEditable
              ? "Email stays read-only — it's this contact's identity across the CRM."
              : "Name and email come from the store record and stay read-only here."}
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="text-xs font-medium text-muted-foreground">Company / clinic</label>
            <input value={form.company} onChange={(e) => field("company", e.target.value)} className={inputCls} placeholder="e.g. Bonnie Aesthetics" />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Phone</label>
            <input value={form.phone} onChange={(e) => field("phone", e.target.value)} className={inputCls} placeholder="+44 …" />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">WhatsApp</label>
            <input value={form.whatsapp} onChange={(e) => field("whatsapp", e.target.value)} className={inputCls} placeholder="+44 …" />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Agreed pricing</label>
            <input value={form.agreedPricing} onChange={(e) => field("agreedPricing", e.target.value)} className={inputCls} placeholder="e.g. 10% off list" />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Customer type</label>
            <select value={form.customerType} onChange={(e) => field("customerType", e.target.value)} className={inputCls + " capitalize"}>
              <option value="">—</option>
              {Array.from(
                new Set([...CUSTOMER_TYPES, ...form.customCustomerTypes, ...(form.customerType ? [form.customerType] : [])].filter(Boolean)),
              ).map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Account status</label>
            <select value={form.accountStatusOverride} onChange={(e) => field("accountStatusOverride", e.target.value)} className={inputCls}>
              <option value="">Auto (computed)</option>
              {ACCOUNT_STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Pipeline stage</label>
            <select value={form.pipelineStage} onChange={(e) => field("pipelineStage", e.target.value)} className={inputCls}>
              <option value="">No stage</option>
              {DEAL_STAGES.map((s) => (
                <option key={s.value} value={s.value}>{dealStageLabel(s.value)}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-muted-foreground">Add a note (optional)</label>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="Logged alongside this edit — e.g. what you agreed."
            className="mt-1 w-full resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      </ModalBody>
      <ModalFooter className="justify-between">
        <LogCallButton customerKey={customerKey} contactName={name} contactPhone={form.phone.trim() || null} />
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving ? <RiLoader4Line className="size-4 animate-spin" /> : null} Save changes
          </Button>
        </div>
      </ModalFooter>
    </Modal>
  );
}

/** Shared lazy trigger: fetch the contact's current fields on click, then open
 * the modal pre-filled — the fetch is what makes the name section possible
 * (editability is decided server-side by the contact's source). */
function useLazyQuickEdit(customerKey: string) {
  const [loading, setLoading] = useState(false);
  const [initial, setInitial] = useState<QuickEditInitial | null>(null);

  async function open() {
    if (loading) return;
    setLoading(true);
    try {
      setInitial(await fetchInitial(customerKey));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't load this contact");
    } finally {
      setLoading(false);
    }
  }
  return { loading, initial, open, close: () => setInitial(null) };
}

/** Detail-page trigger: a full "Quick edit" button. */
export function QuickEditContact({ customerKey, name }: { customerKey: string; name: string }) {
  const { loading, initial, open, close } = useLazyQuickEdit(customerKey);
  return (
    <>
      <Button variant="outline" size="sm" onClick={open} disabled={loading}>
        {loading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiEdit2Line className="size-4" />} Quick edit
      </Button>
      {initial ? <QuickEditContactModal customerKey={customerKey} name={name} initial={initial} onClose={close} /> : null}
    </>
  );
}

/** Contacts-list trigger: the small icon button on each row. */
export function QuickEditRowButton({
  customerKey,
  name,
  onSaved,
}: {
  customerKey: string;
  name: string;
  onSaved?: () => void;
}) {
  const { loading, initial, open, close } = useLazyQuickEdit(customerKey);
  return (
    <>
      <button
        type="button"
        onClick={open}
        disabled={loading}
        title="Quick edit"
        aria-label={`Quick edit ${name}`}
        className="inline-flex size-7 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
      >
        {loading ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiEdit2Line className="size-3.5" />}
      </button>
      {initial ? (
        <QuickEditContactModal
          customerKey={customerKey}
          name={name}
          initial={initial}
          onClose={close}
          onSaved={onSaved}
        />
      ) : null}
    </>
  );
}
