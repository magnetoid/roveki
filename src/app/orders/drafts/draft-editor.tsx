"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fillBlanks, contactDisplayName, formatAddressLine, formatPhones } from "@/lib/orders/prefill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { RiCloseLine, RiSearchLine, RiAddLine } from "@/lib/icons/remix-shim";
import { appCurrency, formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface Line {
  key: string;
  productId: number | null;
  /** Which variant of a variable product. Carried through save AND pricing: drop
   * it and the store falls back to the parent, which WooCommerce prices at its
   * cheapest variation and cannot actually fulfil. */
  variationId: number | null;
  name: string;
  sku: string | null;
  quantity: number;
  unitAmount: number;
}
interface Product {
  id: number;
  name: string;
  price: string | null;
  sku: string | null;
}
interface StorePriceView {
  currency: string | null;
  goods: number;
  discount: number;
  delivery: number;
  deliveryTax: number;
  tax: number;
  total: number;
  taxEnabled: boolean;
  pricesIncludeTax: boolean;
  couponApplied: boolean;
  quantityAdjusted: boolean;
}
/** A delivery charge suggested from the shop's OWN written rules — advisory,
 * never applied on its own. `amount: null` means the rules didn't settle it. */
interface ShippingAdviceView {
  amount: number | null;
  label: string;
  reasoning: string;
  uncertain: boolean;
}
/** A delivery option the STORE rated for this quote's address. */
interface StoreShippingOption {
  id: string;
  label: string;
  cost: number;
  tax: number;
}
interface ShippingRate {
  key: string;
  label: string;
  zone: string;
  amount: number | null;
  free: boolean;
  condition: string | null;
}
export interface DraftEditorData {
  id?: number;
  status?: string;
  customerKey?: string | null;
  companyName?: string | null;
  couponCode?: string | null;
  currency?: string | null;
  shippingLabel?: string | null;
  shippingAmount?: string | null;
  shippingAddress?: Record<string, string | null | undefined> | null;
  note?: string | null;
  customerNote?: string | null;
  items?: {
    productId: number | null;
    variationId?: number | null;
    name: string | null;
    sku: string | null;
    quantity: number;
    unitAmount: string | null;
  }[];
}

let seq = 0;
const rowKey = () => `l${seq++}`;

/** Trimmed address, or null when every field is blank (no address at all). */
function addressPayload(a: Record<string, string>): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(a)) {
    const t = (v ?? "").trim();
    if (t) out[k] = k === "country" ? t.toUpperCase().slice(0, 2) : t;
  }
  return Object.keys(out).length ? out : null;
}

/** Delivery-address fields, matching what WooCommerce stores on an order. */
const ADDRESS_FIELDS = [
  { key: "first_name", label: "First name", w: "w-36" },
  { key: "last_name", label: "Last name", w: "w-36" },
  { key: "address_1", label: "Address", w: "w-64" },
  { key: "address_2", label: "Address line 2", w: "w-48" },
  { key: "city", label: "Town / city", w: "w-40" },
  { key: "postcode", label: "Postcode", w: "w-32" },
  { key: "country", label: "Country (2-letter)", w: "w-28" },
  { key: "phone", label: "Phone", w: "w-40" },
] as const;

export function DraftEditor({
  initial,
  onDirtyChange,
  storeQuotes = true,
}: {
  initial?: DraftEditorData;
  /** Told whenever there are unsaved changes, so the page can stop an order
   * being created from a draft that no longer matches what's on screen. */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Whether "Get delivery options for this address" is offered (Settings →
   * Delivery). Resolved on the server and passed in, rather than discovered by
   * pressing the button and reading a 409 — a control that appears, is clicked,
   * and only then admits it is switched off is worse than one that was never
   * there. Defaults to on so a caller that hasn't been updated keeps today's
   * behaviour instead of silently losing the feature.
   */
  storeQuotes?: boolean;
}) {
  const router = useRouter();
  const editing = initial?.id != null;

  const [customerKey, setCustomerKey] = useState(initial?.customerKey ?? "");
  const [couponCode, setCouponCode] = useState(initial?.couponCode ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [customerNote, setCustomerNote] = useState(initial?.customerNote ?? "");
  const [lines, setLines] = useState<Line[]>(
    (initial?.items ?? []).map((it) => ({
      key: rowKey(),
      productId: it.productId,
      variationId: it.variationId ?? null,
      name: it.name ?? "",
      sku: it.sku,
      quantity: it.quantity,
      unitAmount: it.unitAmount != null ? Number(it.unitAmount) : 0,
    })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The store's own price for these exact lines. The CRM can only estimate (it
  // has neither the tax rules nor the coupon), so this is the real figure —
  // fetched on demand and invalidated as soon as the lines change beneath it.
  const [price, setPrice] = useState<StorePriceView | null>(null);
  const [pricedSnapshot, setPricedSnapshot] = useState<string | null>(null);
  const [pricing, setPricing] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);

  // Delivery. The store can't rate shipping for an order created over REST (no
  // cart), so the operator picks one of the store's own configured rates and we
  // put that exact line on the order. Without it the pay-link charges goods only.
  const [shippingLabel, setShippingLabel] = useState(initial?.shippingLabel ?? "");
  const [shippingAmount, setShippingAmount] = useState(
    initial?.shippingAmount != null ? Number(initial.shippingAmount) : 0,
  );
  const [rates, setRates] = useState<ShippingRate[]>([]);
  // Which store rate is selected, by its stable key. A saved draft only stores
  // the label + amount (that's all the order needs), so an existing delivery
  // shows as "Something else…" until the operator re-picks — better than
  // guessing a rate by label and quietly implying a zone we can't confirm.
  const [pickedRate, setPickedRate] = useState(initial?.shippingLabel ? "__custom" : "");
  // Delivery options the STORE worked out for this address — zone, weight,
  // free-shipping thresholds and coupons included. The configured list below is
  // every rate the store HAS; this is the subset that actually applies here.
  const [storeRates, setStoreRates] = useState<StoreShippingOption[] | null>(null);
  const [ratingShipping, setRatingShipping] = useState(false);
  // Suggestion from the shop's written delivery rules (Settings → Delivery).
  // `adviceOff` latches once the server reports no policy is configured, so the
  // button disappears instead of offering something that can never work.
  const [advice, setAdvice] = useState<ShippingAdviceView | null>(null);
  const [advising, setAdvising] = useState(false);
  const [adviceOff, setAdviceOff] = useState(false);
  const [rateError, setRateError] = useState<string | null>(null);
  // Which address+lines the options were rated for, so a later edit doesn't
  // leave stale options on screen looking current.
  const [ratedSnapshot, setRatedSnapshot] = useState<string | null>(null);
  // Delivery address. Carried onto the order so it's complete in WooCommerce and
  // tax is worked out against the customer rather than the shop's own address.
  const [addr, setAddr] = useState<Record<string, string>>(() => {
    const a = initial?.shippingAddress ?? {};
    return Object.fromEntries(ADDRESS_FIELDS.map((f) => [f.key, (a[f.key] ?? "") as string]));
  });
  const setAddrField = (k: string, v: string) => setAddr((prev) => ({ ...prev, [k]: v }));
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/orders/drafts/shipping-rates");
        if (res.ok) setRates((await res.json()).rates ?? []);
      } catch {
        /* graceful-off: fall back to typing an amount */
      }
    })();
  }, []);

  /**
   * Fill the delivery details we already hold for this customer.
   *
   * The CRM has had their address and phone since their first order, and the
   * quote editor asked for it again every time — so an order for a regular
   * customer meant re-typing an address already on file, or sending without one.
   *
   * ONLY EMPTY FIELDS ARE FILLED. That is the whole safety rule here: the
   * operator may be deliberately shipping somewhere else, or correcting a bad
   * address, and silently replacing what they just typed with what the store
   * happens to hold would be worse than not filling anything. A field with
   * anything in it is left exactly alone.
   */
  const [prefilled, setPrefilled] = useState<string | null>(null);
  const [lookedUp, setLookedUp] = useState<string | null>(null);
  /**
   * Who the store says this email belongs to, shown large above the email box.
   *
   * Held separately from `addr` on purpose. The fields below are the operator's
   * to change — they may be shipping this order somewhere else entirely — so if
   * the banner rendered from them it would simply agree with whatever was typed
   * and confirm nothing. This is the ACCOUNT, and it keeps saying so.
   *
   * `null` means no account (a new customer), which is worth saying out loud:
   * silence reads as "the lookup hasn't happened yet".
   */
  const [account, setAccount] = useState<{
    name: string | null;
    address: string | null;
    phones: string | null;
  } | null>(null);
  const [accountMiss, setAccountMiss] = useState(false);
  useEffect(() => {
    const key = customerKey.trim().toLowerCase();
    // Only once per address, and only for something that could be one.
    if (!key || key === lookedUp || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)) return;
    let cancelled = false;
    // Debounced: this fires per keystroke while someone types an address.
    const t = setTimeout(async () => {
      setLookedUp(key);
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(key)}/contact`);
        if (!res.ok || cancelled) return;
        const { contact } = (await res.json()) as { contact?: Record<string, string> | null };
        if (cancelled) return;
        if (!contact) {
          setAccount(null);
          setAccountMiss(true);
          return;
        }
        setAccount({
          name: contactDisplayName(contact),
          address: formatAddressLine(contact),
          phones: formatPhones(contact),
        });
        setAccountMiss(false);
        let filled: string[] = [];
        setAddr((prev) => {
          const r = fillBlanks(prev, contact, ADDRESS_FIELDS);
          filled = r.filled;
          return r.next;
        });
        // Said out loud, because a form that fills itself and says nothing is a
        // form people stop checking.
        if (filled.length) setPrefilled(`Filled ${filled.join(", ")} from their account — check it's still current.`);
      } catch {
        /* graceful-off: they can still type it by hand */
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [customerKey, lookedUp]);

  const currency = initial?.currency || appCurrency();
  const goodsTotal = lines.reduce((s, l) => s + (Number.isFinite(l.unitAmount) ? l.unitAmount : 0) * (l.quantity || 0), 0);
  const shipping = shippingLabel.trim() && Number.isFinite(shippingAmount) ? shippingAmount : 0;
  const total = goodsTotal + shipping;

  // Unsaved-changes signal. Compared against the values this editor was opened
  // with, so it clears again if the operator undoes an edit by hand.
  const snapshot = JSON.stringify({
    customerKey: customerKey.trim(),
    couponCode: couponCode.trim(),
    shippingLabel: shippingLabel.trim(),
    shippingAmount: shippingLabel.trim() ? shippingAmount : null,
    shippingAddress: addressPayload(addr),
    note: note.trim(),
    customerNote: customerNote.trim(),
    lines: lines.map((l) => [l.productId, l.variationId, l.name.trim(), l.quantity, l.unitAmount]),
  });
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  useEffect(() => {
    onDirtyChange?.(snapshot !== savedSnapshot);
  }, [snapshot, savedSnapshot, onDirtyChange]);

  /**
   * What the delivery SUGGESTION was computed from.
   *
   * Deliberately narrower than `snapshot`: it omits the shipping label and
   * amount, because applying the suggestion writes exactly those — keying off
   * the full snapshot would mark the advice stale the instant you accepted it.
   * It covers the things that genuinely change the answer: the goods, the
   * destination, the coupon and the currency.
   *
   * Without this the panel simply outlived the order it described. Add two more
   * items and a suggestion made for a £40 basket sat there unchanged next to a
   * £900 one, still reading "free delivery over £50" and still one click from
   * being applied.
   */
  const adviceKey = JSON.stringify({
    lines: lines.filter((l) => l.name.trim() && l.quantity > 0).map((l) => [l.name.trim(), l.quantity, l.unitAmount]),
    destination: [addr.city, addr.state, addr.postcode, addr.country].filter(Boolean).join(", "),
    coupon: couponCode.trim(),
    currency,
  });
  const [advisedKey, setAdvisedKey] = useState<string | null>(null);
  const adviceStale = advice != null && advisedKey !== adviceKey;

  /** Ask the store to price exactly what's on screen (not the saved row — the
   * operator is mid-edit when they ask, and pricing the saved version would
   * quote something they aren't looking at). */
  async function checkPrice() {
    setPricing(true);
    setPriceError(null);
    const asked = snapshot;
    try {
      const res = await fetch("/api/orders/price", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: lines
            .filter((l) => l.productId != null)
            .map((l) => ({ productId: l.productId, variationId: l.variationId, quantity: l.quantity })),
          coupon: couponCode.trim() || null,
          customerEmail: customerKey.trim() || null,
          shippingAmount: shippingLabel.trim() ? shippingAmount : null,
          shippingAddress: addressPayload(addr),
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
   * Until now the operator picked from the store's statically configured rates
   * and that exact amount went onto the order — so choosing "Standard" for a
   * customer in a surcharged zone undercharged them, silently. Only WooCommerce
   * knows which zone an address falls in, what the basket weighs, and whether a
   * free-shipping threshold or coupon applies.
   */
  /**
   * Ask the shop's own written delivery rules what this quote's delivery should
   * cost (Settings → Delivery). A SUGGESTION: it fills nothing in, it renders a
   * figure and the rule behind it, and applying is a separate click — the
   * amount here is relayed verbatim as the customer's delivery charge.
   *
   * Hidden entirely once the server says no policy is written (409), so an
   * unconfigured install never shows a button that can't do anything.
   */
  async function suggestDelivery() {
    setAdvising(true);
    setAdvice(null);
    // Captured BEFORE the await: the operator can keep typing while the model
    // thinks, and the answer belongs to the order as it was when asked.
    const asked = adviceKey;
    setAdvisedKey(asked);
    try {
      const res = await fetch("/api/orders/drafts/shipping-advice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          currency,
          destination: [addr.city, addr.state, addr.postcode, addr.country].filter(Boolean).join(", ") || null,
          lines: lines
            .filter((l) => l.name.trim() && l.quantity > 0)
            .map((l) => ({ name: l.name.trim(), quantity: l.quantity, unitAmount: l.unitAmount })),
          // Only known once the store has priced this quote. Sending undefined
          // means "unknown", which the advisor states plainly rather than
          // assuming a VAT basis and applying a threshold to the wrong number.
          pricesIncludeTax: price?.pricesIncludeTax ?? null,
          couponCode: couponCode.trim() || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        advice?: ShippingAdviceView;
        error?: string;
        unavailable?: boolean;
      };
      if (data.unavailable) {
        setAdviceOff(true);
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

  async function fetchDeliveryOptions() {
    setRatingShipping(true);
    setRateError(null);
    const asked = snapshot;
    try {
      const res = await fetch("/api/orders/price", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: lines
            .filter((l) => l.productId != null)
            .map((l) => ({ productId: l.productId, variationId: l.variationId, quantity: l.quantity })),
          coupon: couponCode.trim() || null,
          customerEmail: customerKey.trim() || null,
          shippingAddress: addressPayload(addr),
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
  const ratesStale = storeRates != null && ratedSnapshot !== snapshot;

  const priceStale = price != null && pricedSnapshot !== snapshot;
  const hasStoreLines = lines.some((l) => l.productId != null);
  // A custom line exists only in the CRM: the store has no product to price, so
  // it would be missing from the figure the store returns. Refuse rather than
  // label a total "priced by your store" that omits a line the operator can see.
  // (The create path refuses mixed drafts for the same reason.)
  const hasCustomLines = lines.some((l) => l.productId == null && !!l.name.trim());
  // The store answers in ITS currency. If the draft says otherwise, the numbers
  // are not comparable and adding them would be nonsense.
  const currencyMismatch = Boolean(price?.currency && price.currency !== currency);

  // Product search (debounced) against the local Woo mirror.
  //
  // BROWSABLE, not search-only. This used to bail on an empty query and hide the
  // dropdown, so clicking into the box showed nothing at all — there was no way
  // to see what you sell without already knowing its name, and the operator has
  // to pick from the catalogue, not recall it. The endpoint has always answered
  // an empty term with the best sellers; only the client refused to ask.
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    if (!pickerOpen) return;
    const q = query.trim();
    // No debounce on the opening list — it is one request with a stable URL and
    // waiting 250ms to show anything is what makes a picker feel broken.
    const t = setTimeout(
      async () => {
        try {
          const res = await fetch(`/api/orders/products?q=${encodeURIComponent(q)}&limit=${q ? 20 : 50}`);
          if (res.ok) setResults((await res.json()).products ?? []);
        } catch {
          /* search is best-effort */
        }
      },
      q ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [query, pickerOpen]);

  function addProduct(p: Product) {
    setLines((ls) => [
      ...ls,
      { key: rowKey(), productId: p.id, variationId: null, name: p.name, sku: p.sku, quantity: 1, unitAmount: Number(p.price) || 0 },
    ]);
    setQuery("");
    setPickerOpen(false);
  }
  const addBlank = () =>
    setLines((ls) => [...ls, { key: rowKey(), productId: null, variationId: null, name: "", sku: null, quantity: 1, unitAmount: 0 }]);
  const patchLine = (key: string, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const removeLine = (key: string) => setLines((ls) => ls.filter((l) => l.key !== key));

  async function save() {
    setSaving(true);
    setError(null);
    const body = {
      customerKey: customerKey.trim() || null,
      couponCode: couponCode.trim() || null,
      // Label and amount travel together — the server refuses half a delivery line.
      shippingLabel: shippingLabel.trim() || null,
      shippingAmount: shippingLabel.trim() ? shippingAmount : null,
      shippingAddress: addressPayload(addr),
      note: note.trim() || null,
      customerNote: customerNote.trim() || null,
      items: lines
        .filter((l) => l.productId != null || l.name.trim())
        .map((l) => ({
          productId: l.productId,
          variationId: l.variationId,
          name: l.name.trim() || null,
          sku: l.sku,
          quantity: l.quantity,
          unitAmount: l.unitAmount,
        })),
    };
    try {
      const res = editing
        ? await fetch(`/api/orders/drafts/${initial!.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
        : await fetch(`/api/orders/drafts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) {
        setError((await res.json().catch(() => ({}))).error ?? "Save failed");
        setSaving(false);
        return;
      }
      const id = editing ? initial!.id : (await res.json()).id;
      // What's on screen is now what's stored — clear the unsaved-changes flag so
      // the send panel unblocks.
      setSavedSnapshot(snapshot);
      router.push(`/orders/drafts/${id}`);
      router.refresh();
    } catch {
      setError("Save failed");
      setSaving(false);
    }
  }

  async function del() {
    if (!editing || !confirm("Delete this draft?")) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/orders/drafts/${initial!.id}`, { method: "DELETE" });
      // A mid-send draft is refused (deleting it would orphan the real store order
      // being created). Say so — navigating away as if it worked leaves the
      // operator staring at a draft that's still there, with no explanation.
      if (!res.ok) {
        setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't delete this draft");
        setSaving(false);
        return;
      }
    } catch {
      setError("Couldn't delete this draft");
      setSaving(false);
      return;
    }
    router.push("/orders?status=drafts");
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {/* WHO YOU ARE QUOTING, DIRECTLY UNDER THE PAGE TITLE (feedback #31).
          "Draft #18" names the record; this names the person, in the size that
          question deserves, before any field asks you to type anything.

          It reports the ACCOUNT — the name, address and phone the store holds —
          not the form below it. That distinction is the whole point: the fields
          further down are the operator's to change (this order may be shipping
          somewhere else entirely), so a header rendered from them would simply
          agree with whatever was typed and confirm nothing. An email typo shows
          up here as the wrong person's name rather than as a silently empty
          form.

          Phone was asked for in feedback #30 AND #31 and shipped in neither, so
          confirming a delivery meant leaving the page you were quoting from. */}
      {account || accountMiss ? (
        <div className="rounded-lg border bg-muted/40 px-4 py-3">
          {account ? (
            <>
              <div className="font-heading text-19 font-black tracking-[-0.02em] leading-tight tracking-tight">
                {account.name ?? "Existing customer"}
              </div>
              <div className="mt-1 text-sm text-muted-foreground">
                {account.address ?? "No address on their account yet."}
              </div>
              {/* Absent is said out loud rather than left blank — a missing line
                  is indistinguishable from a line that failed to load. */}
              <div className="mt-0.5 text-sm text-muted-foreground">
                {account.phones ?? "No phone number on their account."}
              </div>
            </>
          ) : (
            <div className="text-sm text-muted-foreground">
              No account for this email yet — this will be a new customer. Fill the name and address below.
            </div>
          )}
        </div>
      ) : null}
      {/* WHO the order is for, first — the order the work actually happens in:
          identify the customer, capture where it's going, then what's in it,
          then how it ships. The address used to live inside Delivery, three
          cards down, which meant the person you were quoting was described at
          the bottom of the page and their address further down still. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Customer</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex flex-wrap gap-3">
            <div className="min-w-64 flex-1">
              <label className="mb-1 block text-xs text-muted-foreground">Customer email</label>
              <Input
                type="email"
                placeholder="customer@example.com"
                value={customerKey}
                onChange={(e) => setCustomerKey(e.target.value)}
              />
            </div>
            <div className="min-w-48">
              <label className="mb-1 block text-xs text-muted-foreground">Coupon code (applied at checkout)</label>
              <Input placeholder="e.g. WELCOME10" value={couponCode} onChange={(e) => setCouponCode(e.target.value)} />
            </div>
          </div>

          <div className="border-t pt-3">
            <div className="text-xs font-bold">Name &amp; delivery address (optional)</div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Carried onto the order, so it&apos;s complete in your store and tax is worked out against the customer
              rather than your shop&apos;s own address.
            </p>
            {prefilled ? <p className="mt-1 text-xs text-emerald-600">{prefilled}</p> : null}
            <div className="mt-2 flex flex-wrap gap-2">
              {ADDRESS_FIELDS.map((f) => (
                <label key={f.key} className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {f.label}
                  <Input
                    className={f.w}
                    value={addr[f.key] ?? ""}
                    onChange={(e) => setAddrField(f.key, e.target.value)}
                  />
                </label>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Products</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {/* product search */}
          <div className="relative">
            <div className="flex items-center gap-2 rounded-md border px-2">
              <RiSearchLine className="size-4 text-muted-foreground" />
              <input
                className="h-9 flex-1 bg-transparent text-sm outline-none"
                placeholder="Search products, or click to browse…"
                value={query}
                onFocus={() => setPickerOpen(true)}
                onChange={(e) => setQuery(e.target.value)}
                // Closed on blur, but not before a click on a result lands —
                // the list is a sibling, so mousedown-then-blur would unmount it
                // out from under the click.
                onBlur={() => setTimeout(() => setPickerOpen(false), 150)}
              />
              <Button type="button" variant="ghost" size="sm" onClick={addBlank}>
                <RiAddLine className="size-4" /> Custom line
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
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-accent"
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
                  <input
                    className="h-9 flex-1 rounded-md border bg-transparent px-2 text-sm outline-none focus:ring-1 focus:ring-ring"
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
                    <RiCloseLine className="size-4" />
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
                  <div className="flex justify-between border-t pt-2 text-base font-bold">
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
                  <div className="flex justify-between border-t pt-2 text-base font-bold">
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
                  disabled={pricing || !hasStoreLines || hasCustomLines}
                >
                  {pricing ? "Asking your store…" : price && !priceStale ? "Re-check price" : "Check price with store"}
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
                onClick={fetchDeliveryOptions}
                disabled={ratingShipping}
              >
                {ratingShipping ? "Asking your store…" : "Get delivery options for this address"}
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
            {!adviceOff ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={suggestDelivery}
                disabled={advising || !lines.some((l) => l.name.trim() && l.quantity > 0)}
              >
                {advising ? "Working it out…" : "Suggest from your delivery rules"}
              </Button>
            ) : null}
          </div>
          {rateError ? <p className="text-xs text-amber-600">{rateError}</p> : null}
          {advice ? (
            <div
              className={cn(
                "rounded-xl border p-3 text-sm",
                adviceStale
                  ? "border-muted-foreground/30 bg-muted/40"
                  : advice.uncertain
                    ? "border-amber-500/40 bg-amber-500/5"
                    : "border-emerald-500/40 bg-emerald-500/5",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={cn("font-bold", adviceStale && "text-muted-foreground line-through")}>
                  {advice.uncertain
                    ? "Your rules don't settle this one"
                    : `${advice.label} — ${formatCurrency(advice.amount ?? 0, currency)}`}
                </span>
                {/* Applying is a deliberate act: this number becomes what the
                    customer is charged for delivery. Never pre-filled — and
                    withdrawn entirely once the order has moved underneath it,
                    because the cheapest way to charge the wrong postage is to
                    leave a stale figure sitting next to a live "Use this". */}
                {!advice.uncertain && advice.amount != null && !adviceStale ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setPickedRate("__custom");
                      setShippingLabel(advice.label);
                      setShippingAmount(advice.amount ?? 0);
                      setAdvice(null);
                      toast.success("Delivery charge applied — check it before you send");
                    }}
                  >
                    Use this
                  </Button>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{advice.reasoning}</p>
              {adviceStale ? (
                <p className="mt-1 text-xs font-bold text-amber-600">
                  The order changed after this was worked out — ask again.
                </p>
              ) : !advice.uncertain ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  From your written rules, not your store. If your store can price this address, that answer wins.
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs font-bold text-muted-foreground">
              Delivery
              <select
                className="h-9 min-w-56 rounded-md border border-input bg-background px-2 text-sm text-foreground"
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
                <option value="">No delivery charge</option>
                {storeRates && storeRates.length > 0 && !ratesStale ? (
                  <optgroup label="For this address (worked out by your store)">
                    {storeRates.map((r) => (
                      <option key={`store:${r.id}`} value={`store:${r.id}`}>
                        {r.label} — {formatCurrency(r.cost, currency)}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {rates.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                    {r.free ? " — free" : r.amount != null ? ` — ${formatCurrency(r.amount, currency)}` : " — price varies"}
                    {r.zone ? ` (${r.zone})` : ""}
                    {r.condition ? ` · ${r.condition}` : ""}
                  </option>
                ))}
                <option value="__custom">Something else…</option>
              </select>
            </label>
            {shippingLabel.trim() ? (
              <>
                <label className="flex flex-col gap-1 text-xs font-bold text-muted-foreground">
                  Shown to customer as
                  <Input className="w-48" value={shippingLabel} onChange={(e) => setShippingLabel(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-bold text-muted-foreground">
                  Cost
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    className="w-28"
                    value={shippingAmount}
                    onChange={(e) => setShippingAmount(Number(e.target.value) || 0)}
                  />
                </label>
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

      {/* Notes last: written once the order itself is settled, and the two-column
          grid went with the Customer card that now leads the page. */}
      <Card>
          <CardHeader>
            <CardTitle className="text-base">Notes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">Note to customer (goes on the order)</label>
              <textarea
                className="min-h-[60px] w-full rounded-md border bg-transparent p-2 text-sm outline-none focus:ring-1 focus:ring-ring"
                value={customerNote}
                onChange={(e) => setCustomerNote(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">Internal note (private)</label>
              <textarea
                className="min-h-[40px] w-full rounded-md border bg-transparent p-2 text-sm outline-none focus:ring-1 focus:ring-ring"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </CardContent>
      </Card>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <div className="flex items-center justify-between">
        <div>
          {editing && initial?.status ? <Badge variant="outline" className="capitalize">{initial.status}</Badge> : null}
        </div>
        <div className="flex gap-2">
          {editing ? (
            <Button type="button" variant="ghost" onClick={del} disabled={saving}>
              Delete
            </Button>
          ) : null}
          <Button type="button" onClick={save} disabled={saving || lines.length === 0}>
            {saving ? "Saving…" : editing ? "Save changes" : "Create draft"}
          </Button>
        </div>
      </div>
    </div>
  );
}
