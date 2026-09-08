"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiLoader4Line, RiUserAddLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import type { LeadProspect } from "@/db/schema";
import { CUSTOMER_TYPE_VALUES } from "@/lib/crm/constants";
import { capitalize as typeLabel } from "@/lib/format";

const CUSTOM = "__custom__";

/** Import a prospect as a CRM contact — pick a discovered email or type one. */
export function ImportProspectDialog({
  prospect,
  onClose,
  onImported,
}: {
  prospect: LeadProspect;
  onClose: () => void;
  onImported: (customerKey: string) => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [choice, setChoice] = useState(prospect.emails[0]?.value ?? CUSTOM);
  const [custom, setCustom] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [customerType, setCustomerType] = useState("");

  const email = choice === CUSTOM ? custom.trim() : choice;

  function submit() {
    if (!email.includes("@")) return toast.error("Enter a valid email address");
    start(async () => {
      try {
        const res = await fetch(`/api/leadfinder/prospects/${prospect.id}/import`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email,
            firstName: firstName.trim() || undefined,
            lastName: lastName.trim() || undefined,
            customerType: customerType || undefined,
          }),
        });
        const d = (await res.json().catch(() => ({}))) as {
          error?: string;
          customerKey?: string;
          existed?: boolean;
        };
        if (!res.ok || !d.customerKey) throw new Error(d.error ?? "Could not import the prospect");
        const key = d.customerKey;
        toast.success(d.existed ? "Linked to existing customer" : "Imported — view contact", {
          action: {
            label: "View contact",
            onClick: () => router.push(`/contacts/${encodeURIComponent(key)}`),
          },
        });
        onImported(key);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not import the prospect");
      }
    });
  }

  const inputCls =
    "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <Modal open onClose={onClose} size="4xl">
        <ModalHeader title="Import as contact" description={prospect.name} onClose={onClose} />

        <ModalBody className="space-y-3">
          <div>
            <label className="text-xs font-medium text-muted-foreground">Email *</label>
            {prospect.emails.length > 0 ? (
              <div className="mt-1 space-y-1.5">
                {prospect.emails.map((e) => (
                  <label
                    key={e.value}
                    className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors hover:bg-muted/50"
                  >
                    <input
                      type="radio"
                      name="prospect-email"
                      checked={choice === e.value}
                      onChange={() => setChoice(e.value)}
                      className="accent-primary"
                    />
                    <span className="min-w-0 flex-1 truncate">{e.value}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {e.source === "hunter" ? "hunter" : "site"}
                      {typeof e.confidence === "number" ? ` · ${e.confidence}%` : ""}
                    </span>
                  </label>
                ))}
                <label className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors hover:bg-muted/50">
                  <input
                    type="radio"
                    name="prospect-email"
                    checked={choice === CUSTOM}
                    onChange={() => setChoice(CUSTOM)}
                    className="accent-primary"
                  />
                  <span className="shrink-0">Other:</span>
                  <input
                    value={custom}
                    onChange={(e) => {
                      setCustom(e.target.value);
                      setChoice(CUSTOM);
                    }}
                    onFocus={() => setChoice(CUSTOM)}
                    placeholder="name@business.co.uk"
                    type="email"
                    className="min-w-0 flex-1 bg-transparent outline-none"
                  />
                </label>
              </div>
            ) : (
              <input
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                placeholder="name@business.co.uk"
                type="email"
                className={inputCls + " mt-1"}
                autoFocus
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-medium text-muted-foreground">First name</label>
              <input value={firstName} onChange={(e) => setFirstName(e.target.value)} className={inputCls + " mt-1"} />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Last name</label>
              <input value={lastName} onChange={(e) => setLastName(e.target.value)} className={inputCls + " mt-1"} />
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-muted-foreground">Customer type</label>
            <select
              value={customerType}
              onChange={(e) => setCustomerType(e.target.value)}
              className={inputCls + " mt-1"}
            >
              <option value="">—</option>
              {CUSTOMER_TYPE_VALUES.map((t) => (
                <option key={t} value={t}>
                  {typeLabel(t)}
                </option>
              ))}
            </select>
          </div>

          <p className="text-xs text-muted-foreground">
            Phone and company name are attached automatically from the prospect.
          </p>
        </ModalBody>

        <ModalFooter>
          <Button onClick={submit} disabled={pending}>
            {pending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiUserAddLine className="size-4" />}
            Import contact
          </Button>
        </ModalFooter>
    </Modal>
  );
}
