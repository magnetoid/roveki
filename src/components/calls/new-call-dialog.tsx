"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { LoaderCircleIcon, PhoneIcon, SearchIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";

const OPERATOR_PHONE_KEY = "roveki-operator-phone";

interface CustomerResult {
  customerKey: string;
  name: string;
  email: string | null;
  phone: string | null;
}

/** Start an operator-first bridge call: your phone rings, then we dial the
 * client. Pick a customer (prefills their number) or call any number. */
export function NewCallDialog({ onClose, onPlaced }: { onClose: () => void; onPlaced: () => void }) {
  const [pending, start] = useTransition();
  const customerId = useId();
  const clientId = useId();
  const operatorId = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CustomerResult[]>([]);
  const [selected, setSelected] = useState<CustomerResult | null>(null);
  const [clientNumber, setClientNumber] = useState("");
  const [operatorNumber, setOperatorNumber] = useState(() => {
    if (typeof window === "undefined") return "";
    return window.localStorage.getItem(OPERATOR_PHONE_KEY) ?? "";
  });

  // Debounced customer search for the picker. Too-short queries are cleared
  // synchronously in onChange, so the effect only ever schedules a fetch.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/customers/search?q=${encodeURIComponent(q)}`);
        const d = (await res.json().catch(() => ({}))) as { results?: CustomerResult[] };
        setResults(d.results ?? []);
      } catch {
        setResults([]);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [query]);

  // Prefer the server-saved calling number (follows the user across devices) over
  // this device's localStorage default. Runs once on open.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/settings/preferences");
        const d = (await res.json().catch(() => ({}))) as { preferences?: { operatorPhone?: string } };
        const saved = d.preferences?.operatorPhone;
        // Apply the server-saved number only if the field is still the untouched
        // localStorage seed — never clobber a number the user is mid-way typing.
        if (!cancelled && saved) {
          const seed = typeof window !== "undefined" ? window.localStorage.getItem(OPERATOR_PHONE_KEY) ?? "" : "";
          setOperatorNumber((cur) => (cur === seed ? saved : cur));
        }
      } catch {
        /* keep the local default */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function pick(r: CustomerResult) {
    setSelected(r);
    if (r.phone) setClientNumber(r.phone);
    setQuery("");
    setResults([]);
  }

  function submit() {
    if (!clientNumber.trim()) return toast.error("Enter the client's phone number");
    if (!operatorNumber.trim()) return toast.error("Enter your own phone number");
    start(async () => {
      try {
        const res = await fetch("/api/calls", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            customerKey: selected?.customerKey ?? null,
            clientNumber: clientNumber.trim(),
            operatorNumber: operatorNumber.trim(),
          }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(d.error ?? "Could not start the call");
        try {
          window.localStorage.setItem(OPERATOR_PHONE_KEY, operatorNumber.trim());
        } catch {
          // localStorage unavailable — not fatal
        }
        // Persist as this user's cross-device default (best-effort).
        void fetch("/api/settings/preferences", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ operatorPhone: operatorNumber.trim() }),
        }).catch(() => {});
        toast.success("Calling your phone…");
        window.dispatchEvent(new Event("calls:placed")); // wake the global Call HUD immediately
        onPlaced();
        onClose();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not start the call");
      }
    });
  }

  return (
    <Modal open onClose={onClose} size="4xl">
        <ModalHeader title="New call" onClose={onClose} />

        <ModalBody className="space-y-3">
          <div>
            <Label htmlFor={customerId} className="text-xs text-muted-foreground">Customer (optional)</Label>
            {selected ? (
              <div>
                <span className="inline-flex items-center gap-1 rounded-full border bg-muted/40 py-0.5 pl-2.5 pr-1 text-xs animate-fade">
                  <span className="max-w-[220px] truncate">
                    {selected.name}
                    {selected.email ? <span className="text-muted-foreground"> · {selected.email}</span> : null}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    className="rounded-full p-0.5 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <XIcon className="size-3" />
                  </button>
                </span>
              </div>
            ) : (
              <div className="relative">
                <SearchIcon className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                <Input
                  id={customerId}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    if (e.target.value.trim().length < 2) setResults([]);
                  }}
                  placeholder="Search customers, or skip and call any number…"
                  className="pl-8"
                  autoFocus
                />
                {results.length ? (
                  <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-md border bg-popover shadow-lg">
                    {results.map((r) => (
                      <button
                        type="button"
                        key={r.customerKey}
                        onClick={() => pick(r)}
                        className="block w-full px-3 py-2 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <div className="font-medium">{r.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {[r.email, r.phone].filter(Boolean).join(" · ") || "no phone on file"}
                        </div>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={clientId} className="text-xs text-muted-foreground">Client number *</Label>
            <Input
              id={clientId}
              value={clientNumber}
              onChange={(e) => setClientNumber(e.target.value)}
              placeholder="+44 7700 900123"
              type="tel"
            />
            <p className="text-xs text-muted-foreground">International format, e.g. +44…</p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={operatorId} className="text-xs text-muted-foreground">Your phone *</Label>
            <Input
              id={operatorId}
              value={operatorNumber}
              onChange={(e) => setOperatorNumber(e.target.value)}
              placeholder="+44 7700 900456"
              type="tel"
            />
          </div>

          <p className="text-xs text-muted-foreground">
            {
              "Your phone rings first. Answer it and we'll connect the client — the call is recorded and a notice is played to them."
            }
          </p>
        </ModalBody>

        <ModalFooter>
          <Button onClick={submit} disabled={pending}>
            {pending ? <LoaderCircleIcon className="size-4 animate-spin" /> : <PhoneIcon className="size-4" />}
            Call now
          </Button>
        </ModalFooter>
    </Modal>
  );
}
