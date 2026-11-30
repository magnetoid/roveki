"use client";

import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import type { Line, ShippingRate } from "./types";
import type { StorePricing } from "./use-store-pricing";
import type { DeliveryAdvice } from "./use-delivery-advice";

/**
 * How the order ships, and what that costs.
 *
 * Three sources of a delivery figure, in descending authority: what the STORE
 * rated for this exact address (zone, weight, thresholds and coupons all
 * included), the store's statically configured rate list, and a suggestion read
 * out of the shop's own written rules. None of them fills the charge in by
 * itself — applying is always a deliberate click, because this number becomes
 * what the customer is charged.
 *
 * The rate select is keyed on a rate's own key (zone:instance), never its
 * label: the default title is "Flat rate" and the same title routinely appears
 * in several zones, so matching by label resolved to whichever zone came first
 * and charged that zone's price.
 */
export function DeliveryCard({
  storeQuotes,
  pricing,
  advice,
  lines,
  rates,
  pickedRate,
  setPickedRate,
  shippingLabel,
  setShippingLabel,
  shippingAmount,
  setShippingAmount,
  currency,
}: {
  /** Settings → Delivery. The store-rating button is HIDDEN rather than
   * disabled when off: a greyed-out control invites people to work out why, and
   * this one is off because an admin decided the store cannot usefully rate
   * delivery here. The server refuses the call too. */
  storeQuotes: boolean;
  pricing: StorePricing;
  advice: DeliveryAdvice;
  lines: Line[];
  /** Every rate the store HAS configured, as opposed to the ones that apply. */
  rates: ShippingRate[];
  pickedRate: string;
  setPickedRate: (v: string) => void;
  shippingLabel: string;
  setShippingLabel: (v: string) => void;
  shippingAmount: number;
  setShippingAmount: (v: number) => void;
  currency: string;
}) {
  const uid = useId();
  const { storeRates, ratesStale } = pricing;
  const suggestion = advice.advice;
  return (
<Card>
  <CardHeader>
    <CardTitle className="text-base">Delivery</CardTitle>
  </CardHeader>
  <CardContent className="space-y-3">
    <p className="text-xs text-muted-foreground">
      Pick delivery now — otherwise the customer&apos;s payment link covers the goods only. The list below is
      every rate your store has configured
      {storeQuotes
        ? "; use the button to find the ones that actually apply to this customer's address."
        : "."}
    </p>
    <div className="flex flex-wrap items-center gap-2">
      {/* Switchable in Settings → Delivery. The button is hidden rather
          than disabled: a greyed-out control invites people to work out
          why, and this one is off because an admin decided the store
          can't usefully rate delivery here. The server refuses the call
          too — hiding alone would be a switch that isn't one. */}
      {storeQuotes ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={pricing.fetchDeliveryOptions}
          disabled={pricing.ratingShipping}
        >
          {pricing.ratingShipping ? "Asking your store…" : "Get delivery options for this address"}
        </Button>
      ) : null}
      {storeRates && storeRates.length > 0 && !ratesStale ? (
        <span className="text-xs text-emerald-700 dark:text-emerald-400">
          {storeRates.length} option{storeRates.length === 1 ? "" : "s"} for this address
        </span>
      ) : null}
      {ratesStale ? (
        <span className="text-xs text-amber-600">Address or items changed — check again.</span>
      ) : null}
      {!advice.off ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={advice.suggest}
          disabled={advice.advising || !lines.some((l) => l.name.trim() && l.quantity > 0)}
        >
          {advice.advising ? "Working it out…" : "Suggest from your delivery rules"}
        </Button>
      ) : null}
    </div>
    {pricing.rateError ? <p className="text-xs text-amber-600">{pricing.rateError}</p> : null}
    {suggestion ? (
      <div
        className={cn(
          "rounded-xl border p-3 text-sm",
          advice.stale
            ? "border-muted-foreground/30 bg-muted/40"
            : suggestion.uncertain
              ? "border-amber-500/40 bg-amber-500/5"
              : "border-emerald-500/40 bg-emerald-500/5",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={cn("font-medium", advice.stale && "text-muted-foreground line-through")}>
            {suggestion.uncertain
              ? "Your rules don't settle this one"
              : `${suggestion.label} — ${formatCurrency(suggestion.amount ?? 0, currency)}`}
          </span>
          {/* Applying is a deliberate act: this number becomes what the
              customer is charged for delivery. Never pre-filled — and
              withdrawn entirely once the order has moved underneath it,
              because the cheapest way to charge the wrong postage is to
              leave a stale figure sitting next to a live "Use this". */}
          {!suggestion.uncertain && suggestion.amount != null && !advice.stale ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setPickedRate("__custom");
                setShippingLabel(suggestion.label);
                setShippingAmount(suggestion.amount ?? 0);
                advice.clear();
                toast.success("Delivery charge applied — check it before you send");
              }}
            >
              Use this
            </Button>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{suggestion.reasoning}</p>
        {advice.stale ? (
          <p className="mt-1 text-xs font-medium text-amber-600">
            The order changed after this was worked out — ask again.
          </p>
        ) : !suggestion.uncertain ? (
          <p className="mt-1 text-xs text-muted-foreground">
            From your written rules, not your store. If your store can price this address, that answer wins.
          </p>
        ) : null}
      </div>
    ) : null}
    <div className="flex flex-wrap items-end gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-rate`} className="text-xs text-muted-foreground">Delivery</Label>
        <NativeSelect
          id={`${uid}-rate`}
          className="w-full min-w-56"
          // Keyed on the rate's own key (zone:instance), NOT its label.
          // WooCommerce's default title is "Flat rate" and the same title
          // routinely appears in several zones — matching by label would
          // resolve to whichever zone happened to come first and charge
          // that zone's price.
          value={pickedRate}
          onChange={(e) => {
            const v = e.target.value;
            setPickedRate(v);
            if (v === "") {
              setShippingLabel("");
              setShippingAmount(0);
              return;
            }
            if (v === "__custom") {
              setShippingLabel("Delivery");
              setShippingAmount(0);
              return;
            }
            if (v.startsWith("store:")) {
              // A rate the store itself returned for this address: it
              // already accounts for zone, weight and any free-shipping
              // threshold, so its cost is the real one. Tax is added by
              // WooCommerce on the order, as with every other rate here.
              const picked = (storeRates ?? []).find((r) => `store:${r.id}` === v);
              if (!picked) return;
              setShippingLabel(picked.label);
              setShippingAmount(picked.cost);
              return;
            }
            const rate = rates.find((r) => r.key === v);
            if (!rate) return;
            setShippingLabel(rate.label);
            // A rate whose cost is a WooCommerce formula has no fixed number.
            // Zero it rather than leaving the PREVIOUS rate's price sitting
            // there looking like this rate's price.
            setShippingAmount(rate.amount ?? 0);
          }}
        >
          <NativeSelectOption value="">No delivery charge</NativeSelectOption>
          {storeRates && storeRates.length > 0 && !ratesStale ? (
            <NativeSelectOptGroup label="For this address (worked out by your store)">
              {storeRates.map((r) => (
                <NativeSelectOption key={`store:${r.id}`} value={`store:${r.id}`}>
                  {r.label} — {formatCurrency(r.cost, currency)}
                </NativeSelectOption>
              ))}
            </NativeSelectOptGroup>
          ) : null}
          {rates.map((r) => (
            <NativeSelectOption key={r.key} value={r.key}>
              {r.label}
              {r.free ? " — free" : r.amount != null ? ` — ${formatCurrency(r.amount, currency)}` : " — price varies"}
              {r.zone ? ` (${r.zone})` : ""}
              {r.condition ? ` · ${r.condition}` : ""}
            </NativeSelectOption>
          ))}
          <NativeSelectOption value="__custom">Something else…</NativeSelectOption>
        </NativeSelect>
      </div>
      {shippingLabel.trim() ? (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor={`${uid}-label`} className="text-xs text-muted-foreground">Shown to customer as</Label>
            <Input id={`${uid}-label`} className="w-48" value={shippingLabel} onChange={(e) => setShippingLabel(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${uid}-cost`} className="text-xs text-muted-foreground">Cost</Label>
            <Input
              id={`${uid}-cost`}
              type="number"
              min={0}
              step="0.01"
              className="w-28"
              value={shippingAmount}
              onChange={(e) => setShippingAmount(Number(e.target.value) || 0)}
            />
          </div>
        </>
      ) : null}
    </div>
    {rates.length === 0 ? (
      <p className="text-xs text-muted-foreground">
        Couldn&apos;t read your store&apos;s shipping rates just now — choose “Something else…” to enter a delivery
        charge by hand.
      </p>
    ) : null}

  </CardContent>
</Card>
  );
}
