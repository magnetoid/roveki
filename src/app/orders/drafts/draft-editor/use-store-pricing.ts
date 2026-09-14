"use client";

import { useState } from "react";
import { addressPayload, type Line, type StorePriceView, type StoreShippingOption } from "./types";

/**
 * What the STORE says this quote costs, and what it says delivery to this
 * address costs. Both ask the same endpoint, so they live together.
 *
 * The CRM can only estimate — it has neither the tax rules nor the coupon — so
 * these are the real figures. Each is invalidated the moment the lines change
 * beneath it, which is what `priceStale` and `ratesStale` are for: a total
 * labelled "priced by your store" that no longer describes what is on screen is
 * worse than no total.
 */

/** Everything the store needs to price the quote as it stands on screen — not
 * the saved row, because the operator is mid-edit when they ask. */
export interface QuoteInput {
  lines: Line[];
  couponCode: string;
  customerKey: string;
  shippingLabel: string;
  shippingAmount: number;
  addr: Record<string, string>;
  /** The dirty-state fingerprint, used to mark an answer stale. */
  snapshot: string;
  currency: string;
}

export interface StorePricing {
  price: StorePriceView | null;
  pricing: boolean;
  priceError: string | null;
  priceStale: boolean;
  currencyMismatch: boolean;
  checkPrice: () => Promise<void>;
  storeRates: StoreShippingOption[] | null;
  ratesStale: boolean;
  ratingShipping: boolean;
  rateError: string | null;
  fetchDeliveryOptions: () => Promise<void>;
}

export function useStorePricing(quote: QuoteInput): StorePricing {
  const [price, setPrice] = useState<StorePriceView | null>(null);
  const [pricedSnapshot, setPricedSnapshot] = useState<string | null>(null);
  const [pricing, setPricing] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);

  // Delivery options the STORE worked out for this address — zone, weight,
  // free-shipping thresholds and coupons included. The configured rate list is
  // every rate the store HAS; this is the subset that actually applies here.
  const [storeRates, setStoreRates] = useState<StoreShippingOption[] | null>(null);
  const [ratedSnapshot, setRatedSnapshot] = useState<string | null>(null);
  const [ratingShipping, setRatingShipping] = useState(false);
  const [rateError, setRateError] = useState<string | null>(null);

  /** The line items the store can actually price: catalogue lines only. */
  const storeItems = () =>
    quote.lines
      .filter((l) => l.productId != null)
      .map((l) => ({ productId: l.productId, variationId: l.variationId, quantity: l.quantity }));

  async function checkPrice() {
    setPricing(true);
    setPriceError(null);
    const asked = quote.snapshot;
    try {
      const res = await fetch("/api/orders/price", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: storeItems(),
          coupon: quote.couponCode.trim() || null,
          customerEmail: quote.customerKey.trim() || null,
          shippingAmount: quote.shippingLabel.trim() ? quote.shippingAmount : null,
          shippingAddress: addressPayload(quote.addr),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { price?: StorePriceView; error?: string };
      if (!res.ok) throw new Error(data.error ?? "The store couldn't price this order.");
      setPrice(data.price ?? null);
      setPricedSnapshot(asked);
    } catch (e) {
      setPrice(null);
      setPriceError(e instanceof Error ? e.message : "Couldn't reach the store.");
    } finally {
      setPricing(false);
    }
  }

  /**
   * Ask the store what delivery actually costs for THIS address.
   *
   * Picking from the statically configured rates and putting that exact amount
   * on the order undercharged a customer in a surcharged zone, silently. Only
   * the store knows which zone an address falls in, what the basket weighs, and
   * whether a free-shipping threshold or coupon applies.
   */
  async function fetchDeliveryOptions() {
    setRatingShipping(true);
    setRateError(null);
    const asked = quote.snapshot;
    try {
      const res = await fetch("/api/orders/price", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: storeItems(),
          coupon: quote.couponCode.trim() || null,
          customerEmail: quote.customerKey.trim() || null,
          shippingAddress: addressPayload(quote.addr),
          rateShipping: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        price?: StorePriceView & { shippingOptions?: StoreShippingOption[]; shippingRated?: boolean };
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "The store couldn't work out delivery for this address.");
      const opts = data.price?.shippingOptions ?? [];
      setStoreRates(opts);
      setRatedSnapshot(asked);
      // An empty list after a SUCCESSFUL rating is a real answer — the store
      // ships nowhere near this address — and the operator has to see it rather
      // than assume the call silently failed.
      if (data.price?.shippingRated && opts.length === 0) {
        setRateError("Your store offers no delivery to this address. Check the address, or add a rate for that zone.");
      }
    } catch (e) {
      setStoreRates(null);
      setRateError(e instanceof Error ? e.message : "Couldn't reach the store.");
    } finally {
      setRatingShipping(false);
    }
  }

  return {
    price,
    pricing,
    priceError,
    priceStale: price != null && pricedSnapshot !== quote.snapshot,
    // The store answers in ITS currency. If the draft says otherwise the numbers
    // are not comparable and adding them would be nonsense.
    currencyMismatch: Boolean(price?.currency && price.currency !== quote.currency),
    checkPrice,
    storeRates,
    ratesStale: storeRates != null && ratedSnapshot !== quote.snapshot,
    ratingShipping,
    rateError,
    fetchDeliveryOptions,
  };
}
