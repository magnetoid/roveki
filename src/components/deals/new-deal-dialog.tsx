"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { DEAL_STAGES } from "@/lib/crm/constants";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

/** Safe subset of a staff user passed from the server (never the full row). */
export interface OwnerOption {
  id: number;
  name: string | null;
  email: string;
}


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
        <PlusIcon className="size-4" /> New deal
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
                <Label className="text-xs font-medium text-muted-foreground">Title *</Label>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. First Roveki order — Skin Clinic London"
                  className="mt-1"
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-xs font-medium text-muted-foreground">Value (ex-VAT)</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="0.00"
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs font-medium text-muted-foreground">Stage</Label>
                  <NativeSelect value={stage} onChange={(e) => setStage(e.target.value)} className="mt-1 w-full">
                    {DEAL_STAGES.map((s) => (
                      <NativeSelectOption key={s.value} value={s.value}>
                        {s.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
              </div>

              <div>
                <Label className="text-xs font-medium text-muted-foreground">Customer email / key</Label>
                <Input
                  value={customerKey}
                  onChange={(e) => setCustomerKey(e.target.value)}
                  placeholder="Optional — leave empty for a standalone deal"
                  className="mt-1"
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  When set, the deal shows on that customer&rsquo;s profile.
                </p>
              </div>

              <div>
                <Label className="text-xs font-medium text-muted-foreground">Products of interest</Label>
                <Input
                  value={productsInterest}
                  onChange={(e) => setProductsInterest(e.target.value)}
                  placeholder="e.g. Roveki, Lumi Eyes"
                  className="mt-1"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-xs font-medium text-muted-foreground">Expected close</Label>
                  <Input
                    type="date"
                    value={expectedCloseAt}
                    onChange={(e) => setExpectedCloseAt(e.target.value)}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs font-medium text-muted-foreground">Owner</Label>
                  <NativeSelect value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className="mt-1 w-full">
                    {users.map((u) => (
                      <NativeSelectOption key={u.id} value={String(u.id)}>
                        {u.name?.trim() || u.email}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
              </div>
            </ModalBody>

            <ModalFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <LoaderCircleIcon className="size-4 animate-spin" /> : <PlusIcon className="size-4" />}
                Create deal
              </Button>
            </ModalFooter>
            </form>
      </Modal>
    </>
  );
}
