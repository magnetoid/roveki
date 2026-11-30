"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CreditCardIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import type { PaymentLink } from "@/db/schema";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

const CURRENCIES = ["gbp", "eur", "usd"];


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
        <CreditCardIcon className="size-4" /> New payment link
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} size="4xl">
            <ModalHeader title="New payment link for this deal" onClose={() => setOpen(false)} />

            <ModalBody className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs font-medium text-muted-foreground">Amount *</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs font-medium text-muted-foreground">Currency</Label>
                  <NativeSelect value={currency} onChange={(e) => setCurrency(e.target.value)} className="mt-1 w-full">
                    {CURRENCIES.map((c) => (
                      <NativeSelectOption key={c} value={c}>
                        {c.toUpperCase()}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
              </div>

              <div>
                <Label className="text-xs font-medium text-muted-foreground">Billing email</Label>
                <Input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Optional — where to send the link"
                  className="mt-1"
                />
              </div>

              <div>
                <Label className="text-xs font-medium text-muted-foreground">Description</Label>
                <Input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional — shown to the payer"
                  className="mt-1"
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
                {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : <CreditCardIcon className="size-4" />}
                Create link
              </Button>
            </ModalFooter>
      </Modal>
    </>
  );
}
