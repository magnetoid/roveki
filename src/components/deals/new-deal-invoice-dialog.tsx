"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  RiAddLine,
  RiDeleteBinLine,
  RiFileList3Line,
  RiLoader4Line,
  RiSearchLine,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { lineSubtotal, type InvoiceLineItem } from "@/lib/stripe/types";
import { formatCurrency } from "@/lib/format";

interface Recipient {
  customerKey?: string | null;
  name: string;
  email?: string;
}
type Line = InvoiceLineItem;

const CURRENCIES = ["gbp", "eur", "usd"];
const fmt = (n: number, ccy: string) => formatCurrency(n, ccy.toUpperCase());

/**
 * Deal-scoped invoice dialog. Like the standalone new-invoice dialog, but every
 * invoice it raises is attached to `dealId`. When the deal already has a
 * customer, the recipient is prefilled (and the customer search is skipped),
 * though the billing email stays editable.
 */
export function NewDealInvoiceDialog({
  dealId,
  stripeConfigured,
  recipient,
}: {
  dealId: number;
  stripeConfigured: boolean;
  recipient?: Recipient | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Recipient[]>([]);
  const [email, setEmail] = useState(recipient?.email ?? "");
  const [name, setName] = useState(recipient?.name ?? "");
  const [customerKey, setCustomerKey] = useState<string | null>(recipient?.customerKey ?? null);
  const [currency, setCurrency] = useState("gbp");
  const [dueDays, setDueDays] = useState(14);
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<Line[]>([{ description: "", quantity: 1, unitAmount: 0 }]);

  // When the deal has a customer we prefill the recipient and hide the search.
  const hasPrefilledCustomer = Boolean(recipient?.customerKey || recipient?.name);

  const subtotal = lineSubtotal(lines);

  function reset() {
    setQuery("");
    setResults([]);
    setEmail(recipient?.email ?? "");
    setName(recipient?.name ?? "");
    setCustomerKey(recipient?.customerKey ?? null);
    setCurrency("gbp");
    setDueDays(14);
    setMemo("");
    setLines([{ description: "", quantity: 1, unitAmount: 0 }]);
  }

  async function search(q: string) {
    setQuery(q);
    if (q.trim().length < 2) return setResults([]);
    try {
      const res = await fetch(`/api/customers/search?q=${encodeURIComponent(q)}`);
      setResults(((await res.json()).results ?? []) as Recipient[]);
    } catch {
      setResults([]);
    }
  }

  function pickCustomer(r: Recipient) {
    setCustomerKey(r.customerKey ?? null);
    setName(r.name ?? "");
    setEmail(r.email ?? r.customerKey ?? "");
    setQuery("");
    setResults([]);
  }

  function setLine(i: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }
  const addLine = () => setLines((p) => [...p, { description: "", quantity: 1, unitAmount: 0 }]);
  const removeLine = (i: number) => setLines((p) => (p.length > 1 ? p.filter((_, idx) => idx !== i) : p));

  async function submit() {
    if (!email.includes("@")) return toast.error("Enter a billing email");
    const clean = lines
      .map((l) => ({
        description: l.description.trim(),
        quantity: Number(l.quantity) || 0,
        unitAmount: Number(l.unitAmount) || 0,
      }))
      .filter((l) => l.description && l.quantity > 0);
    if (!clean.length) return toast.error("Add at least one line item with a description and quantity");
    setSaving(true);
    try {
      const res = await fetch("/api/invoices", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dealId, customerKey, email, name, currency, dueDays, memo, lineItems: clean }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Could not create invoice");
      toast.success(stripeConfigured ? "Draft invoice created in Stripe" : "Local draft created");
      reset();
      setOpen(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create invoice");
    } finally {
      setSaving(false);
    }
  }

  const inputCls =
    "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <RiFileList3Line className="size-4" /> New invoice
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} size="4xl">
            <ModalHeader title="New invoice for this deal" onClose={() => setOpen(false)} />

            <ModalBody className="space-y-4">
              {!stripeConfigured ? (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                  Stripe isn&rsquo;t connected — this saves a local draft. Set <code>STRIPE_SECRET_KEY</code> to create
                  and email a real Stripe invoice.
                </div>
              ) : null}

              {/* Bill to */}
              <div>
                <label className="text-xs font-medium text-muted-foreground">Bill to</label>
                {hasPrefilledCustomer ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Billing the deal&rsquo;s customer{name ? ` — ${name}` : ""}. You can still override the billing
                    email below.
                  </p>
                ) : (
                  <div className="relative mt-1">
                    <RiSearchLine className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                    <input
                      value={query}
                      onChange={(e) => search(e.target.value)}
                      placeholder="Search a customer, or fill the email below…"
                      className={inputCls + " pl-8"}
                    />
                    {results.length ? (
                      <div className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-md border bg-popover shadow-lg">
                        {results.map((r) => (
                          <button
                            key={r.customerKey ?? r.email ?? r.name}
                            onClick={() => pickCustomer(r)}
                            className="block w-full px-3 py-2 text-left text-sm hover:bg-muted/50"
                          >
                            <div className="font-medium">{r.name}</div>
                            <div className="text-xs text-muted-foreground">{r.email}</div>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )}
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Billing email *"
                    className={inputCls}
                  />
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Name / clinic"
                    className={inputCls}
                  />
                </div>
                {customerKey ? (
                  <p className="mt-1 text-xs text-muted-foreground">Linked to customer {customerKey}</p>
                ) : null}
              </div>

              {/* Line items */}
              <div>
                <label className="text-xs font-medium text-muted-foreground">Items</label>
                <div className="mt-1 space-y-2">
                  {lines.map((l, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input
                        value={l.description}
                        onChange={(e) => setLine(i, { description: e.target.value })}
                        placeholder="Description"
                        className={inputCls + " flex-1"}
                      />
                      <input
                        type="number"
                        min={1}
                        value={l.quantity}
                        onChange={(e) => setLine(i, { quantity: Number(e.target.value) })}
                        className={inputCls + " w-16 text-right"}
                        title="Quantity"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={l.unitAmount}
                        onChange={(e) => setLine(i, { unitAmount: Number(e.target.value) })}
                        className={inputCls + " w-24 text-right"}
                        title="Unit price"
                      />
                      <Button variant="ghost" size="icon-sm" onClick={() => removeLine(i)} title="Remove line">
                        <RiDeleteBinLine className="size-4" />
                      </Button>
                    </div>
                  ))}
                </div>
                <Button variant="ghost" size="sm" onClick={addLine} className="mt-2 gap-1 text-xs">
                  <RiAddLine className="size-4" /> Add line
                </Button>
              </div>

              {/* Options */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Currency</label>
                  <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={inputCls + " mt-1"}>
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Due in (days)</label>
                  <input
                    type="number"
                    min={0}
                    value={dueDays}
                    onChange={(e) => setDueDays(Number(e.target.value))}
                    className={inputCls + " mt-1"}
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Memo (shown on the invoice)</label>
                <input
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  placeholder="Optional note"
                  className={inputCls + " mt-1"}
                />
              </div>
            </ModalBody>

            <ModalFooter className="justify-between">
              <span className="text-sm">
                Subtotal <span className="font-semibold tabular-nums">{fmt(subtotal, currency)}</span>
              </span>
              <Button onClick={submit} disabled={saving}>
                {saving ? <RiLoader4Line className="size-4 animate-spin" /> : <RiFileList3Line className="size-4" />}
                {stripeConfigured ? "Create Stripe draft" : "Create draft"}
              </Button>
            </ModalFooter>
      </Modal>
    </>
  );
}
