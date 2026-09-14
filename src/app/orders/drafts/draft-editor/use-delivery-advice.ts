"use client";

import { useState } from "react";
import type { Line, ShippingAdviceView } from "./types";

/**
 * What the shop's OWN written delivery rules say this quote's delivery should
 * cost (Settings → Delivery).
 *
 * A SUGGESTION: it fills nothing in, it renders a figure and the rule behind
 * it, and applying is a separate click — the amount here is relayed verbatim as
 * the customer's delivery charge, so it is never pre-filled.
 *
 * `off` latches once the server reports no policy is configured, so the button
 * disappears instead of offering something that can never work.
 */
export interface DeliveryAdvice {
  advice: ShippingAdviceView | null;
  advising: boolean;
  off: boolean;
  /** The order moved after the suggestion was made. */
  stale: boolean;
  suggest: () => Promise<void>;
  /** Cleared when the operator applies it — the figure is now on the order. */
  clear: () => void;
}

export function useDeliveryAdvice(input: {
  lines: Line[];
  addr: Record<string, string>;
  couponCode: string;
  currency: string;
  /** Only known once the store has priced this quote. Null means "unknown",
   * which the advisor states plainly rather than assuming a VAT basis and
   * applying a threshold to the wrong number. */
  pricesIncludeTax: boolean | null;
}): DeliveryAdvice {
  const [advice, setAdvice] = useState<ShippingAdviceView | null>(null);
  const [advising, setAdvising] = useState(false);
  const [off, setOff] = useState(false);
  const [advisedKey, setAdvisedKey] = useState<string | null>(null);

  const destination = [input.addr.city, input.addr.state, input.addr.postcode, input.addr.country]
    .filter(Boolean)
    .join(", ");

  /**
   * What the SUGGESTION was computed from.
   *
   * Deliberately narrower than the editor's dirty-state snapshot: it omits the
   * shipping label and amount, because applying the suggestion writes exactly
   * those — keying off the full snapshot would mark the advice stale the
   * instant you accepted it. It covers what genuinely changes the answer: the
   * goods, the destination, the coupon and the currency.
   *
   * Without this the panel outlived the order it described. Add two more items
   * and a suggestion made for a £40 basket sat unchanged next to a £900 one,
   * still reading "free delivery over £50" and still one click from applying.
   */
  const adviceKey = JSON.stringify({
    lines: input.lines
      .filter((l) => l.name.trim() && l.quantity > 0)
      .map((l) => [l.name.trim(), l.quantity, l.unitAmount]),
    destination,
    coupon: input.couponCode.trim(),
    currency: input.currency,
  });

  async function suggest() {
    setAdvising(true);
    setAdvice(null);
    // Captured BEFORE the await: the operator can keep typing while the model
    // thinks, and the answer belongs to the order as it was when asked.
    setAdvisedKey(adviceKey);
    try {
      const res = await fetch("/api/orders/drafts/shipping-advice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          currency: input.currency,
          destination: destination || null,
          lines: input.lines
            .filter((l) => l.name.trim() && l.quantity > 0)
            .map((l) => ({ name: l.name.trim(), quantity: l.quantity, unitAmount: l.unitAmount })),
          pricesIncludeTax: input.pricesIncludeTax,
          couponCode: input.couponCode.trim() || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        advice?: ShippingAdviceView;
        error?: string;
        unavailable?: boolean;
      };
      if (data.unavailable) {
        setOff(true);
        return;
      }
      if (!res.ok || !data.advice) {
        setAdvice({
          amount: null,
          label: "Delivery",
          reasoning: data.error ?? "Couldn't work out a suggestion.",
          uncertain: true,
        });
        return;
      }
      setAdvice(data.advice);
    } catch {
      setAdvice({ amount: null, label: "Delivery", reasoning: "Network error — try again.", uncertain: true });
    } finally {
      setAdvising(false);
    }
  }

  return {
    advice,
    advising,
    off,
    stale: advice != null && advisedKey !== adviceKey,
    suggest,
    clear: () => setAdvice(null),
  };
}
