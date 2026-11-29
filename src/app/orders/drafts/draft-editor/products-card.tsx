"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import type { Line, Product } from "./types";
import type { ProductSearch } from "./use-product-search";
import type { StorePricing } from "./use-store-pricing";

/**
 * What is in the order, and what it costs.
 *
 * The two columns of figures are deliberately never mixed. The CRM's own
 * estimate shows until the store has priced the quote; once it has, the store's
 * figures REPLACE the estimate rows rather than sitting beside them — showing
 * both produced a breakdown that did not add up.
 *
 * A catalogue line's price is read-only because the create command sends only
 * product id and quantity: the store looks the price up itself, so an edit here
 * changed the quote the operator read out and nothing else, while the pay-link
 * still charged full catalogue price. Custom lines stay editable; they are
 * CRM-only either way.
 */
export function ProductsCard({
  search,
  pricing,
  lines,
  addProduct,
  addBlank,
  patchLine,
  removeLine,
  currency,
  goodsTotal,
  shippingLabel,
  shipping,
  total,
  couponCode,
}: {
  search: ProductSearch;
  pricing: StorePricing;
  lines: Line[];
  addProduct: (p: Product) => void;
  addBlank: () => void;
  patchLine: (key: string, patch: Partial<Line>) => void;
  removeLine: (key: string) => void;
  currency: string;
  goodsTotal: number;
  shippingLabel: string;
  shipping: number;
  /** The CRM's estimate: goods plus delivery, no tax and no coupon. */
  total: number;
  couponCode: string;
}) {
  const { query, setQuery, results, open: pickerOpen, setOpen: setPickerOpen } = search;
  const { price, priceStale, currencyMismatch, checkPrice, pricing: asking, priceError } = pricing;
  // A custom line exists only in the CRM: the store has no product to price, so
  // it would be missing from the figure the store returns. Refuse rather than
  // label a total "priced by your store" that omits a line the operator sees.
  const hasStoreLines = lines.some((l) => l.productId != null);
  const hasCustomLines = lines.some((l) => l.productId == null && !!l.name.trim());
  return (
<Card>
  <CardHeader>
    <CardTitle className="text-base">Products</CardTitle>
  </CardHeader>
  <CardContent className="space-y-3">
    {/* product search */}
    <div className="relative">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-8"
          placeholder="Search products, or click to browse…"
          value={query}
          onFocus={() => setPickerOpen(true)}
          onChange={(e) => setQuery(e.target.value)}
          // Closed on blur, but not before a click on a result lands —
          // the list is a sibling, so mousedown-then-blur would unmount it
          // out from under the click.
          onBlur={() => setTimeout(() => setPickerOpen(false), 150)}
          />
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={addBlank}>
          <PlusIcon className="size-4" /> Custom line
        </Button>
      </div>
      {pickerOpen && results.length > 0 && (
        <div className="absolute z-10 mt-1 max-h-80 w-full overflow-y-auto overflow-x-hidden rounded-md border bg-popover shadow-md">
          {!query.trim() && (
            <div className="border-b px-3 py-1.5 text-xs text-muted-foreground">
              Your best sellers — type to search the rest
            </div>
          )}
          {results.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => addProduct(p)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="truncate">
                {p.name}
                {p.sku ? <span className="ml-2 text-xs text-muted-foreground">{p.sku}</span> : null}
              </span>
              <span className="tabular-nums text-muted-foreground">{formatCurrency(p.price ?? 0, currency)}</span>
            </button>
          ))}
        </div>
      )}
    </div>

    {/* lines */}
    {lines.length === 0 ? (
      <p className="py-4 text-center text-sm text-muted-foreground">No items yet — search above or add a custom line.</p>
    ) : (
      <div className="space-y-2">
        {lines.map((l) => (
          <div key={l.key} className="flex items-center gap-2">
            <Input
              className="flex-1"
              placeholder="Item name"
              value={l.name}
              onChange={(e) => patchLine(l.key, { name: e.target.value })}
            />
            <Input
              type="number"
              min={1}
              className="w-16"
              value={l.quantity}
              onChange={(e) => patchLine(l.key, { quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
              aria-label="Quantity"
            />
            {/* A catalogue line's price is the STORE'S. The create command
                sends only product id + quantity — the store looks the price
                up itself — so an edit here changed the quote the operator
                read out and nothing else: the pay-link still charged full
                catalogue price. Read-only rather than silently ignored.
                Custom lines stay editable; they're CRM-only either way. */}
            {l.productId != null ? (
              <span
                className="w-24 rounded-md border border-dashed px-2 py-1.5 text-right text-sm tabular-nums text-muted-foreground"
                title="Priced by your store"
              >
                {formatCurrency(l.unitAmount, currency)}
              </span>
            ) : (
              <Input
                type="number"
                min={0}
                step="0.01"
                className="w-24"
                value={l.unitAmount}
                onChange={(e) => patchLine(l.key, { unitAmount: Number(e.target.value) || 0 })}
                aria-label="Unit price"
              />
            )}
            <span className="w-20 text-right text-sm tabular-nums">{formatCurrency(l.unitAmount * l.quantity, currency)}</span>
            <Button type="button" variant="ghost" size="icon" onClick={() => removeLine(l.key)} aria-label="Remove line">
              <XIcon className="size-4" />
            </Button>
          </div>
        ))}
        <div className="flex justify-between border-t pt-2 text-sm">
          <span className="text-muted-foreground">Goods</span>
          <span className="tabular-nums">{formatCurrency(goodsTotal, currency)}</span>
        </div>
        {shippingLabel.trim() ? (
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">{shippingLabel.trim()} (before tax)</span>
            <span className="tabular-nums">{formatCurrency(shipping, currency)}</span>
          </div>
        ) : null}
        {price && !priceStale && !currencyMismatch ? (
          <>
            {/* The store's OWN figures replace the estimate rows — mixing
                the two columns produced a breakdown that didn't add up. */}
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Goods (store)</span>
              <span className="tabular-nums">{formatCurrency(price.goods, price.currency || currency)}</span>
            </div>
            {price.discount > 0 ? (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Discount{couponCode.trim() ? ` (${couponCode.trim()})` : ""}</span>
                <span className="tabular-nums">−{formatCurrency(price.discount, price.currency || currency)}</span>
              </div>
            ) : null}
            {price.delivery > 0 ? (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Delivery</span>
                <span className="tabular-nums">{formatCurrency(price.delivery, price.currency || currency)}</span>
              </div>
            ) : null}
            {/* One tax row only. `tax` already includes the delivery tax —
                showing both listed the same money twice. */}
            {price.taxEnabled && price.tax > 0 ? (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">
                  {price.pricesIncludeTax ? "Of which tax" : "Tax"}
                </span>
                <span className="tabular-nums">{formatCurrency(price.tax, price.currency || currency)}</span>
              </div>
            ) : null}
            <div className="flex justify-between border-t pt-2 text-base font-medium">
              <span>Total</span>
              <span className="tabular-nums">{formatCurrency(price.total, price.currency || currency)}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Priced by your store — this is what the customer will be asked to pay.
              {couponCode.trim() && !price.couponApplied ? (
                <>
                  {" "}
                  <span className="text-amber-700 dark:text-amber-400">
                    Your store rejected the coupon “{couponCode.trim()}”, so it isn&apos;t in this total and the
                    customer won&apos;t get it.
                  </span>
                </>
              ) : null}
              {price.quantityAdjusted ? (
                <>
                  {" "}
                  <span className="text-amber-700 dark:text-amber-400">
                    Your store changed a quantity while pricing (a product may be limited to one per order, or
                    short on stock), so the real order won&apos;t match this quote — check the lines above.
                  </span>
                </>
              ) : null}
            </p>
          </>
        ) : (
          <>
            <div className="flex justify-between border-t pt-2 text-base font-medium">
              <span>Estimated total</span>
              <span className="tabular-nums">{formatCurrency(total, currency)}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              An estimate: it can&apos;t include tax on delivery, or a coupon — your store works both out.
              {price && !price.pricesIncludeTax
                ? " Your store's product prices exclude VAT, so it adds VAT on top of the figure above."
                : ""}
              {priceStale ? " The lines changed since the store priced this." : ""}
              {currencyMismatch
                ? ` Your store priced this in ${price?.currency}, but this draft is in ${currency} — the figures aren't comparable, so the store's total isn't shown.`
                : ""}
            </p>
          </>
        )}
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={checkPrice}
            disabled={asking || !hasStoreLines || hasCustomLines}
          >
            {asking ? "Asking your store…" : price && !priceStale ? "Re-check price" : "Check price with store"}
          </Button>
          {hasCustomLines ? (
            <span className="text-xs text-muted-foreground">
              Your store can&apos;t price custom lines — remove them (it also refuses to create an order with
              them).
            </span>
          ) : priceError ? (
            <span className="text-xs text-muted-foreground">{priceError}</span>
          ) : null}
        </div>
      </div>
    )}
  </CardContent>
</Card>
  );
}
