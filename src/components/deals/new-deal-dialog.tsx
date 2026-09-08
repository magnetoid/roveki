"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { DEAL_STAGES } from "@/lib/crm/constants";

/** Safe subset of a staff user passed from the server (never the full row). */
export interface OwnerOption {
  id: number;
  name: string | null;
  email: string;
}

const inputCls =
  "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

export function NewDealDialog({
  users,
  defaultOwnerId,
}: {
  users: OwnerOption[];
  defaultOwnerId: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");
  const [stage, setStage] = useState("lead");
  const [customerKey, setCustomerKey] = useState("");
  const [productsInterest, setProductsInterest] = useState("");
  const [expectedCloseAt, setExpectedCloseAt] = useState("");
  const [ownerId, setOwnerId] = useState(String(defaultOwnerId));

  function reset() {
    setTitle("");
    setValue("");
    setStage("lead");
    setCustomerKey("");
    setProductsInterest("");
    setExpectedCloseAt("");
    setOwnerId(String(defaultOwnerId));
  }

  function submit() {
    if (!title.trim()) return void toast.error("Give the deal a title");
    start(async () => {
      try {
        const res = await fetch("/api/deals", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: title.trim(),
            value: value.trim() || undefined,
            stage,
            customerKey: customerKey.trim() || null,
            productsInterest: productsInterest.trim() || undefined,
            expectedCloseAt: expectedCloseAt || null,
            ownerId: ownerId ? Number(ownerId) : null,
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error ?? "Could not create deal");
        toast.success("Deal created");
        reset();
        setOpen(false);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not create deal");
      }
    });
  }

  // Once anything is typed, backdrop/Escape must not silently discard it.
  const dirty = Boolean(title || value || customerKey || productsInterest || expectedCloseAt);

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <RiAddLine className="size-4" /> New deal
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} size="xl" closeOnBackdrop={!dirty} closeOnEscape={!dirty}>
            <ModalHeader title="New deal" onClose={() => setOpen(false)} />
            <form
              className="contents"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
            <ModalBody className="space-y-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Title *</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. First Prodermis order — Skin Clinic London"
                  className={inputCls + " mt-1"}
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Value (ex-VAT)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="0.00"
                    className={inputCls + " mt-1"}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Stage</label>
                  <select value={stage} onChange={(e) => setStage(e.target.value)} className={inputCls + " mt-1"}>
                    {DEAL_STAGES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Customer email / key</label>
                <input
                  value={customerKey}
                  onChange={(e) => setCustomerKey(e.target.value)}
                  placeholder="Optional — leave empty for a standalone deal"
                  className={inputCls + " mt-1"}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  When set, the deal shows on that customer&rsquo;s profile.
                </p>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Products of interest</label>
                <input
                  value={productsInterest}
                  onChange={(e) => setProductsInterest(e.target.value)}
                  placeholder="e.g. Prodermis, Lumi Eyes"
                  className={inputCls + " mt-1"}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Expected close</label>
                  <input
                    type="date"
                    value={expectedCloseAt}
                    onChange={(e) => setExpectedCloseAt(e.target.value)}
                    className={inputCls + " mt-1"}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Owner</label>
                  <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className={inputCls + " mt-1"}>
                    {users.map((u) => (
                      <option key={u.id} value={String(u.id)}>
                        {u.name?.trim() || u.email}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </ModalBody>

            <ModalFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiAddLine className="size-4" />}
                Create deal
              </Button>
            </ModalFooter>
            </form>
      </Modal>
    </>
  );
}
