"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowRightIcon, CheckIcon, CircleAlertIcon, LoaderCircleIcon, PlusIcon, SearchIcon, UserPlusIcon, XIcon } from "lucide-react";

interface CustomerHit {
  customerKey: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
}

/** Whether the store-write channel can turn this order into a real WooCommerce
 * order, resolved on the server so the modal can say so UP FRONT rather than
 * after the operator has assembled every line. */
export interface StoreStatus {
  ready: boolean;
  detail: string | null;
  siteUrl: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Host only — "https://shop.example.com/" reads as noise next to a status dot. */
function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//, "").replace(/\/.*$/, "") || null;
  }
}

function initials(hit: CustomerHit): string {
  const src = (hit.name || hit.email || "?").trim();
  const parts = src.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

/**
 * "Create new order" on /orders — the single entry point for taking an order on a
 * customer's behalf.
 *
 * One path, not a menu of them: pick who it's for (optional), and you land in the
 * order builder. The customer field searches real CRM customers rather than asking
 * the operator to remember an exact address, and still accepts a typed email for
 * someone who isn't a customer yet.
 */
export function CreateOrderButton({ store }: { store?: StoreStatus }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CustomerHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<CustomerHit | null>(null);
  const [starting, setStarting] = useState(false);
  const seqRef = useRef(0);

  // Fresh state every time it opens — a customer picked and then cancelled must
  // not silently ride along into the next order. Done in the opening handler
  // rather than an effect: resetting state from an effect body just re-renders.
  function openModal() {
    setQuery("");
    setResults([]);
    setSelected(null);
    setStarting(false);
    setSearching(false);
    setOpen(true);
  }

  useEffect(() => {
    const q = query.trim();
    // Nothing to search. The stale `results` aren't cleared here (that would be a
    // setState straight from an effect body) — render derives what to show from
    // the current query instead.
    if (selected || q.length < 2) return;
    // Sequence guard: a slow early response must not overwrite a later, narrower
    // result set (the classic search-as-you-type flicker back to stale rows).
    const mine = ++seqRef.current;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/customers/search?q=${encodeURIComponent(q)}`);
        const data = (res.ok ? await res.json() : { results: [] }) as { results?: CustomerHit[] };
        if (seqRef.current === mine) setResults(data.results ?? []);
      } catch {
        if (seqRef.current === mine) setResults([]); // search is best-effort; typing an email still works
      } finally {
        if (seqRef.current === mine) setSearching(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [query, selected]);

  const typed = query.trim();
  const typedIsEmail = EMAIL_RE.test(typed);
  // Derived, not stored: with a customer chosen or too little typed there is
  // nothing to offer, whatever the last search happened to return.
  const searchable = !selected && typed.length >= 2;
  const hits = searchable ? results : [];
  const busy = searchable && searching;
  // Offer "use this address" only when it isn't already one of the hits — two rows
  // for the same customer, one of which discards their history, is a trap.
  const offerTyped = searchable && typedIsEmail && !hits.some((r) => (r.email ?? r.customerKey).toLowerCase() === typed.toLowerCase());
  const customer = selected ? selected.customerKey || selected.email || "" : typedIsEmail ? typed : "";

  /**
   * For a known customer, create the draft server-side so it opens with their
   * address already filled in — the same route the "New order" button on a
   * contact's 360 uses. Two entry points to the same task must not disagree
   * about whether the address is known.
   *
   * A brand-new customer (an email typed that we have never seen) has no history
   * to pre-fill from, so it stays a plain navigation to the empty editor. A
   * failure falls back to that too: an unfilled address is a nuisance, a dead
   * button is a broken feature.
   */
  async function start() {
    if (!customer) {
      setOpen(false);
      router.push("/orders/drafts/new");
      return;
    }
    setStarting(true);
    try {
      const res = await fetch("/api/orders/drafts/for-customer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customerKey: customer }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: number };
      if (res.ok && data.id) {
        setOpen(false);
        router.push(`/orders/drafts/${data.id}`);
        return;
      }
    } catch {
      // fall through to the empty editor
    }
    setStarting(false);
    setOpen(false);
    router.push(`/orders/drafts/new?customer=${encodeURIComponent(customer)}`);
  }

  const host = hostOf(store?.siteUrl ?? null);

  return (
    <>
      <Button type="button" onClick={openModal}>
        <PlusIcon className="size-4" /> Create new order
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} size="lg">
        <ModalHeader
          title="Create a new order"
          description="Add the products here, then send it to your shop — WooCommerce creates the real order and the customer’s payment link."
          onClose={() => setOpen(false)}
        />

        <ModalBody className="space-y-4">
          <div>
            <Label className="block text-xs leading-normal text-muted-foreground" htmlFor="new-order-customer">
              Who is this order for?{" "}
              <span className="font-normal">— search your customers, or type a new email. You can also leave it blank.</span>
            </Label>

            {selected ? (
              <div className="mt-2 flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 p-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-medium text-primary">
                  {initials(selected)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{selected.name || selected.email || selected.customerKey}</span>
                  <span className="block truncate text-xs text-muted-foreground">{selected.email || selected.customerKey}</span>
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(null)}>
                  <XIcon className="size-4" /> Change
                </Button>
              </div>
            ) : (
              <>
                <div className="relative mt-2">
                  <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="new-order-customer"
                    autoFocus
                    className="pl-8 pr-8"
                    placeholder="Name or email…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      // Enter takes the obvious choice: the top match, else a
                      // fully-typed address, else nothing. Deliberately NOT
                      // "start blank" on a half-typed name — that discards what
                      // they typed and quietly drops the customer.
                      if (hits[0]) setSelected(hits[0]);
                      else if (!typed || typedIsEmail) start();
                    }}
                  />
                  {busy ? <LoaderCircleIcon className="absolute right-2.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" /> : null}
                </div>

                {hits.length > 0 || offerTyped ? (
                  <div className="mt-2 max-h-56 divide-y divide-border/60 overflow-y-auto rounded-md border">
                    {hits.map((r) => (
                      <button
                        key={r.customerKey}
                        type="button"
                        onClick={() => setSelected(r)}
                        className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">
                          {initials(r)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">
                            {r.name || r.email || r.customerKey}
                            {/* Why this hit matched, when it wasn't the name or
                                email — otherwise a company or phone search
                                returns a list of strangers. */}
                            {r.company ? <span className="ml-1.5 text-xs text-muted-foreground">· {r.company}</span> : null}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {r.email || r.customerKey}
                            {r.phone ? <span className="ml-1.5">· {r.phone}</span> : null}
                          </span>
                        </span>
                        <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground" />
                      </button>
                    ))}
                    {offerTyped ? (
                      <button
                        type="button"
                        onClick={() => setSelected({ customerKey: typed, name: null, email: typed, phone: null, company: null })}
                        className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                          <UserPlusIcon className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">
                            Use <strong>{typed}</strong>
                          </span>
                          <span className="block text-xs text-muted-foreground">Not a customer yet — the order will create them.</span>
                        </span>
                      </button>
                    ) : null}
                  </div>
                ) : searchable && !busy ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    No customer matches “{typed}”. Type their full email address to use it anyway.
                  </p>
                ) : null}
              </>
            )}
          </div>

          {/* What actually happens — the part that surprises people is that the
              shop, not the CRM, ends up owning the order. */}
          <ol className="grid gap-2 rounded-xl border border-dashed bg-muted/30 p-3 text-xs text-muted-foreground sm:grid-cols-3">
            {[
              ["1", "Add products", "Search your catalogue and set quantities."],
              ["2", "Set delivery", "Pick one of your store's own shipping rates."],
              ["3", "Send to your shop", "Creates the real order + a pay-link to send."],
            ].map(([n, title, body]) => (
              <li key={n} className="flex gap-2">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-background text-2xs font-medium text-foreground ring-1 ring-border">
                  {n}
                </span>
                <span className="min-w-0">
                  <span className="block font-medium text-foreground">{title}</span>
                  <span className="block">{body}</span>
                </span>
              </li>
            ))}
          </ol>

          {store ? (
            store.ready ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckIcon className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                Connected to {host ?? "your store"} — orders you create here appear in your shop.
              </p>
            ) : (
              <p className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
                <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
                <span>
                  <strong>Your shop can’t be reached right now</strong>, so this order can’t be created there yet. You can
                  still build it and send it later. {store.detail}
                </span>
              </p>
            )
          ) : null}
        </ModalBody>

        <ModalFooter className="justify-between">
          <Link href="/orders?status=drafts" className="text-sm text-muted-foreground hover:underline" onClick={() => setOpen(false)}>
            Orders in progress
          </Link>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={start} disabled={starting}>
              {starting ? "Starting…" : customer ? "Start order" : "Start without a customer"}
              <ArrowRightIcon className="size-4" />
            </Button>
          </div>
        </ModalFooter>
      </Modal>
    </>
  );
}
