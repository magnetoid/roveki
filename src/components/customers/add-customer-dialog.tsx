"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, UserPlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { CUSTOMER_TYPES } from "@/lib/crm/constants";
import { capitalize as typeLabel } from "@/lib/format";

export function AddCustomerDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [company, setCompany] = useState("");
  const [customerType, setCustomerType] = useState("");

  function reset() {
    setEmail("");
    setFirstName("");
    setLastName("");
    setPhone("");
    setCompany("");
    setCustomerType("");
  }

  function submit() {
    if (!email.trim().includes("@")) return toast.error("Enter a valid email address");
    start(async () => {
      try {
        const res = await fetch("/api/customers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, firstName, lastName, phone, company, customerType }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string; key?: string };
        if (res.status === 409 && d.key) {
          const key = d.key;
          toast.error("This customer already exists", {
            description: d.error,
            action: {
              label: "Open profile",
              onClick: () => router.push(`/contacts/${encodeURIComponent(key)}`),
            },
          });
          return;
        }
        if (!res.ok) throw new Error(d.error ?? "Could not create the customer");
        const key = d.key;
        toast.success("Customer created", {
          // Same affordance as the 409 path — jump straight to the new profile
          // instead of hunting the row in the table.
          action: key
            ? { label: "Open profile", onClick: () => router.push(`/contacts/${encodeURIComponent(key)}`) }
            : undefined,
        });
        reset();
        setOpen(false);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not create the customer");
      }
    });
  }

  // A mis-click on the backdrop (or stray Escape) must not wipe typed input —
  // once anything is filled in, closing requires the explicit × or Cancel.
  const dirty = Boolean(email || firstName || lastName || phone || company || customerType);

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <UserPlusIcon /> Add customer
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} size="lg" closeOnBackdrop={!dirty} closeOnEscape={!dirty}>
        <ModalHeader title="Add customer" onClose={() => setOpen(false)} />
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <ModalBody className="space-y-3">
            <div className="grid gap-1.5">
              <Label htmlFor="add-cust-email" className="text-xs text-muted-foreground">Email *</Label>
              <Input
                id="add-cust-email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@clinic.co.uk"
                type="email"
                autoFocus
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1.5">
                <Label htmlFor="add-cust-first" className="text-xs text-muted-foreground">First name</Label>
                <Input id="add-cust-first" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="add-cust-last" className="text-xs text-muted-foreground">Last name</Label>
                <Input id="add-cust-last" value={lastName} onChange={(e) => setLastName(e.target.value)} />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="add-cust-phone" className="text-xs text-muted-foreground">Phone</Label>
              <Input id="add-cust-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="add-cust-company" className="text-xs text-muted-foreground">Company / clinic</Label>
              <Input id="add-cust-company" value={company} onChange={(e) => setCompany(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="add-cust-type" className="text-xs text-muted-foreground">Customer type</Label>
              <NativeSelect
                id="add-cust-type"
                value={customerType}
                onChange={(e) => setCustomerType(e.target.value)}
                className="w-full"
              >
                <NativeSelectOption value="">—</NativeSelectOption>
                {CUSTOMER_TYPES.map((t) => (
                  <NativeSelectOption key={t} value={t}>
                    {typeLabel(t)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </ModalBody>

          <ModalFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <LoaderCircleIcon className="size-4 animate-spin" /> : <UserPlusIcon className="size-4" />}
              Create customer
            </Button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}
