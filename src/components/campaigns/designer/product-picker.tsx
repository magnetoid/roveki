"use client";

import { Input } from "@/components/ui/input";
import { useEffect, useState } from "react";
import { CheckIcon, LoaderCircleIcon, SearchIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import type { CampaignProduct } from "@/lib/campaigns/commerce-mjml";

/**
 * Product chooser for the designer's commerce blocks. Plain listbox in a Modal
 * (base-ui Menu is banned) with a debounced search over the local product
 * mirror. `max` is how many may be picked: 1 picks on click (the single
 * card), more is a multi-select (3 for the grid, up to 12 for the books block).
 */
export function ProductPicker({
  open,
  max,
  onClose,
  onPick,
}: {
  open: boolean;
  max: number;
  onClose: () => void;
  onPick: (ps: CampaignProduct[]) => void;
}) {
  const multi = max > 1;
  const [q, setQ] = useState("");
  const [results, setResults] = useState<CampaignProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<CampaignProduct[]>([]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // State changes live inside the debounced callback — the repo bans
    // synchronous setState in an effect body (cascading renders).
    const t = setTimeout(() => {
      if (cancelled) return;
      setLoading(true);
      fetch(`/api/campaigns/products?q=${encodeURIComponent(q.trim())}`)
        .then((r) => (r.ok ? r.json() : { products: [] }))
        .then((d: { products?: CampaignProduct[] }) => {
          if (!cancelled) setResults(d.products ?? []);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, open]);

  function reset() {
    setQ("");
    setResults([]);
    setPicked([]);
  }

  function toggle(p: CampaignProduct) {
    if (!multi) {
      onPick([p]);
      reset();
      return;
    }
    setPicked((cur) => (cur.some((x) => x.id === p.id) ? cur.filter((x) => x.id !== p.id) : cur.length >= max ? cur : [...cur, p]));
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        onClose();
        reset();
      }}
      size="lg"
    >
      <ModalHeader
        title={multi ? `Pick products (up to ${max})` : "Pick a product"}
        description="From your store catalog — details are copied into the email as they are right now."
        onClose={() => {
          onClose();
          reset();
        }}
      />
      <ModalBody className="space-y-3">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name or SKU…"
            className="pl-8"
          />
          {loading ? <LoaderCircleIcon className="absolute right-2.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" /> : null}
        </div>
        <div className="max-h-80 overflow-y-auto rounded-md border">
          {results.length === 0 && !loading ? (
            <p className="p-4 text-center text-sm text-muted-foreground">No published products match.</p>
          ) : (
            results.map((p) => {
              const on = picked.some((x) => x.id === p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggle(p)}
                  className={cn(
                    "flex w-full items-center gap-3 border-b px-3 py-2 text-left text-sm outline-none last:border-0 hover:bg-muted focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50",
                    on ? "bg-primary/5" : "",
                  )}
                >
                  {p.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- external store CDN, fixed 40px thumb
                    <img src={p.imageUrl} alt="" className="size-10 shrink-0 rounded-md border object-cover" />
                  ) : (
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-md border bg-muted text-2xs text-muted-foreground">
                      No img
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{p.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {p.sku ? `${p.sku} · ` : ""}
                      {p.price ?? "—"}
                    </span>
                  </span>
                  {multi ? (
                    <span
                      className={cn(
                        "flex size-5 shrink-0 items-center justify-center rounded-full border",
                        on ? "border-primary bg-primary text-white" : "border-muted-foreground/30",
                      )}
                    >
                      {on ? <CheckIcon className="size-3.5" /> : null}
                    </span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </ModalBody>
      {multi ? (
        <ModalFooter>
          <Button
            variant="outline"
            onClick={() => {
              onClose();
              reset();
            }}
          >
            Cancel
          </Button>
          <Button
            disabled={picked.length === 0}
            onClick={() => {
              onPick(picked);
              reset();
            }}
          >
            Insert {picked.length || ""} {picked.length === 1 ? "product" : "products"}
          </Button>
        </ModalFooter>
      ) : null}
    </Modal>
  );
}
