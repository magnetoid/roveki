"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiBankCardLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import type { PaymentLink } from "@/db/schema";

const CURRENCIES = ["gbp", "eur", "usd"];

const inputCls =
  "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

async function copy(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    toast.success("Payment link copied");
  } catch {
    toast.error("Could not copy link");
  }
}

/**
 * Deal-scoped Super Payments dialog. Raises a payment link for `dealId` via
 * POST /api/deals/[id]/payment-link (amount in MAJOR units). Prefills the amount
 * from the deal value and the description from the deal title.
 */
export function NewPaymentLinkDialog({
  dealId,
  defaultAmount,
  defaultDescription,
  defaultEmail,
  defaultCurrency,
}: {
  dealId: number;
  defaultAmount?: string;
  defaultDescription?: string;
  defaultEmail?: string;
  defaultCurrency?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [amount, setAmount] = useState(defaultAmount ?? "");
  const [email, setEmail] = useState(defaultEmail ?? "");
  const [description, setDescription] = useState(defaultDescription ?? "");
  const [currency, setCurrency] = useState((defaultCurrency ?? "gbp").toLowerCase());

  function reset() {
    setAmount(defaultAmount ?? "");
    setEmail(defaultEmail ?? "");
    setDescription(defaultDescription ?? "");
    setCurrency((defaultCurrency ?? "gbp").toLowerCase());
  }

  async function submit() {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return toast.error("Enter an amount greater than zero");
    setSaving(true);
    try {
      const res = await fetch(`/api/deals/${dealId}/payment-link`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          amount: value,
          email: email.trim() || undefined,
          description: description.trim() || undefined,
          currency,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; link?: PaymentLink; error?: string };
      if (!res.ok) throw new Error(d.error ?? "Could not create payment link");
      const url = d.link?.url;
      toast.success("Payment link created", {
        description: url ?? undefined,
        action: url
          ? {
              label: "Copy",
              onClick: () => copy(url),
            }
          : undefined,
      });
      reset();
      setOpen(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create payment link");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <RiBankCardLine className="size-4" /> New payment link
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} size="4xl">
            <ModalHeader title="New payment link for this deal" onClose={() => setOpen(false)} />

            <ModalBody className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Amount *</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className={inputCls + " mt-1"}
                  />
                </div>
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
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Billing email</label>
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Optional — where to send the link"
                  className={inputCls + " mt-1"}
                />
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Description</label>
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional — shown to the payer"
                  className={inputCls + " mt-1"}
                />
              </div>

              <p className="text-xs text-muted-foreground">
                Creates a Super Payments hosted-payment link. Share the URL with the customer — status updates
                automatically once they pay.
              </p>
            </ModalBody>

            <ModalFooter>
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button onClick={submit} disabled={saving}>
                {saving ? <RiLoader4Line className="size-4 animate-spin" /> : <RiBankCardLine className="size-4" />}
                Create link
              </Button>
            </ModalFooter>
      </Modal>
    </>
  );
}
