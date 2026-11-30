"use client";

import { useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { CampaignProduct } from "@/lib/campaigns/commerce-mjml";
import { MAX_BOOK_PICKS, type SlotReason } from "@/lib/dynamic-newsletters/slots";
import { missingLinkNote, REASON_LABEL } from "@/lib/dynamic-newsletters/rail";

/**
 * The rail for the Dynamic newsletters "Books for this reader" block: the
 * author's picks in order, and a way to see what one real reader would get.
 * The canvas shows the first 3 picks; each reader gets the first 3 they don't
 * own, topped up from best-sellers.
 */
export function BooksRail({
  picks,
  showPrices,
  onMove,
  onRemove,
  onAdd,
  onShowPricesChange,
}: {
  picks: CampaignProduct[];
  showPrices: boolean;
  onMove: (index: number, dir: -1 | 1) => void;
  onRemove: (index: number) => void;
  onAdd: () => void;
  onShowPricesChange: (next: boolean) => void;
}) {
  const linkNote = missingLinkNote(picks);
  return (
    <div className="flex flex-col">
      <p className="text-xs leading-[1.45] text-muted-foreground">
        Each reader gets the first 3 of these they don&apos;t own yet. Gaps are filled with best-sellers.
      </p>
      {linkNote ? <p className="mt-2 text-xs leading-[1.45] text-destructive">{linkNote}</p> : null}
      {picks.length ? (
        <ol className="mt-2 flex flex-col">
          {picks.map((p, i) => (
            <li key={p.id} className="flex items-center gap-1 border-b py-1 last:border-b-0">
              <span className="w-4 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-xs font-medium" title={p.name}>
                {p.name}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => onMove(i, -1)}
                disabled={i === 0}
                aria-label={`Move ${p.name} up`}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => onMove(i, 1)}
                disabled={i === picks.length - 1}
                aria-label={`Move ${p.name} down`}
              >
                <ArrowDownIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => onRemove(i)}
                disabled={picks.length <= 1}
                aria-label={`Remove ${p.name}`}
                title={picks.length <= 1 ? "Delete the block to remove the last book" : undefined}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">
          No picks are available. Readers get best-sellers until you add some.
        </p>
      )}
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-xs tabular-nums text-muted-foreground">
          {picks.length} of {MAX_BOOK_PICKS}
        </span>
        {picks.length < MAX_BOOK_PICKS ? (
          <Button type="button" variant="outline" size="xs" onClick={onAdd}>
            Add books…
          </Button>
        ) : null}
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-3 border-t pt-2">
        <span className="text-xs text-muted-foreground">Show prices</span>
        <Switch size="sm" checked={showPrices} onCheckedChange={onShowPricesChange} aria-label="Show prices in the books block" />
      </div>
    </div>
  );
}

type CheckResult = {
  hasOrders: boolean;
  books: { id: number; name: string; reason: SlotReason }[];
  skipped: { id: number; name: string }[];
};

/** "Check a reader": the 3 books one email would get today, and why. */
export function CheckReader({ productIds }: { productIds: number[] }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);

  async function check() {
    const trimmed = email.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/dynamic-newsletters/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed, productIds }),
      });
      const d = (await res.json().catch(() => ({}))) as Partial<CheckResult> & { error?: string };
      if (!res.ok || !Array.isArray(d.books)) {
        setResult(null);
        setError(res.status === 400 ? "Enter a valid email address." : (d.error ?? "Couldn't check this reader."));
        return;
      }
      setResult({ hasOrders: Boolean(d.hasOrders), books: d.books, skipped: d.skipped ?? [] });
    } catch {
      setResult(null);
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void check();
        }}
      >
        <Label htmlFor="check-reader-email" className="text-xs">
          Customer email
        </Label>
        <div className="flex gap-1.5">
          <Input
            id="check-reader-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="reader@example.com"
            className="h-7 min-w-0 flex-1 text-xs"
          />
          <Button type="submit" variant="outline" size="xs" disabled={busy || !email.trim()}>
            {busy ? <LoaderCircleIcon className="animate-spin" /> : null}
            Check
          </Button>
        </div>
      </form>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {result ? (
        <div className="flex flex-col gap-1.5">
          {!result.hasOrders ? (
            <p className="text-xs leading-[1.45] text-muted-foreground">
              No orders on record for this email, so they&apos;d get your first picks.
            </p>
          ) : null}
          <ol className="flex flex-col">
            {result.books.map((b) => (
              <li key={b.id} className="border-b py-1 last:border-b-0">
                <div className="truncate text-xs font-medium" title={b.name}>
                  {b.name}
                </div>
                <div className="text-xs text-muted-foreground">{REASON_LABEL[b.reason]}</div>
              </li>
            ))}
          </ol>
          {result.skipped.length ? (
            <p className="text-xs leading-[1.45] text-muted-foreground">
              Owns {result.skipped.map((s) => s.name).join(", ")}, so these were skipped.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
