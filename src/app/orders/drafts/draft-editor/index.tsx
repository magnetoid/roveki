"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { appCurrency } from "@/lib/format";
import { AccountBanner } from "./account-banner";
import { CustomerCard } from "./customer-card";
import { DeliveryCard } from "./delivery-card";
import { EditorFooter } from "./editor-footer";
import { NotesCard } from "./notes-card";
import { ProductsCard } from "./products-card";
import { ADDRESS_FIELDS, addressPayload, rowKey, type DraftEditorData, type Line, type Product, type ShippingRate } from "./types";
import { useAccountLookup } from "./use-account-lookup";
import { useDeliveryAdvice } from "./use-delivery-advice";
import { useProductSearch } from "./use-product-search";
import { useStorePricing } from "./use-store-pricing";

export type { DraftEditorData } from "./types";

/**
 * The draft order editor.
 *
 * This file owns only the draft ITSELF — the fields that get saved — plus the
 * dirty-state fingerprint and the two actions that leave the page. Everything
 * that talks to the store or the customer record lives in a hook beside it
 * (`use-store-pricing`, `use-delivery-advice`, `use-account-lookup`,
 * `use-product-search`), and each section of the form is its own component. The
 * editor was one 1,125-line function; the seams are the same ones, made real.
 *
 * The page order is the order the work happens in: who it is for, what is in
 * it, how it ships, then what to say about it.
 */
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

  /* ---- the draft itself: exactly the fields that get saved ---- */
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
  // Delivery. The store can't rate shipping for an order created over REST (no
  // cart), so the operator picks one of the store's own configured rates and we
  // put that exact line on the order. Without it the pay-link charges goods only.
  const [shippingLabel, setShippingLabel] = useState(initial?.shippingLabel ?? "");
  const [shippingAmount, setShippingAmount] = useState(
    initial?.shippingAmount != null ? Number(initial.shippingAmount) : 0,
  );
  // Which store rate is selected, by its stable key. A saved draft only stores
  // the label + amount (that's all the order needs), so an existing delivery
  // shows as "Something else…" until the operator re-picks — better than
  // guessing a rate by label and quietly implying a zone we can't confirm.
  const [pickedRate, setPickedRate] = useState(initial?.shippingLabel ? "__custom" : "");
  // Delivery address. Carried onto the order so it's complete in the store and
  // tax is worked out against the customer rather than the shop's own address.
  const [addr, setAddr] = useState<Record<string, string>>(() => {
    const a = initial?.shippingAddress ?? {};
    return Object.fromEntries(ADDRESS_FIELDS.map((f) => [f.key, (a[f.key] ?? "") as string]));
  });
  const setAddrField = (k: string, v: string) => setAddr((prev) => ({ ...prev, [k]: v }));

  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* ---- every rate the store HAS; the subset that applies comes from pricing ---- */
  const [rates, setRates] = useState<ShippingRate[]>([]);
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

  /* ---- everything that talks to the store or the customer record ---- */
  const accountLookup = useAccountLookup(customerKey, setAddr);
  const search = useProductSearch();
  const pricing = useStorePricing({
    lines,
    couponCode,
    customerKey,
    shippingLabel,
    shippingAmount,
    addr,
    snapshot,
    currency,
  });
  const advice = useDeliveryAdvice({
    lines,
    addr,
    couponCode,
    currency,
    pricesIncludeTax: pricing.price?.pricesIncludeTax ?? null,
  });

  /* ---- line editing ---- */
  function addProduct(p: Product) {
    setLines((ls) => [
      ...ls,
      { key: rowKey(), productId: p.id, variationId: null, name: p.name, sku: p.sku, quantity: 1, unitAmount: Number(p.price) || 0 },
    ]);
    search.setQuery("");
    search.setOpen(false);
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
    if (!editing) return;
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
      <AccountBanner account={accountLookup.account} accountMiss={accountLookup.accountMiss} />
      <CustomerCard
        customerKey={customerKey}
        setCustomerKey={setCustomerKey}
        couponCode={couponCode}
        setCouponCode={setCouponCode}
        prefilled={accountLookup.prefilled}
        addr={addr}
        setAddrField={setAddrField}
      />
      <ProductsCard
        search={search}
        pricing={pricing}
        lines={lines}
        addProduct={addProduct}
        addBlank={addBlank}
        patchLine={patchLine}
        removeLine={removeLine}
        currency={currency}
        goodsTotal={goodsTotal}
        shippingLabel={shippingLabel}
        shipping={shipping}
        total={total}
        couponCode={couponCode}
      />
      <DeliveryCard
        storeQuotes={storeQuotes}
        pricing={pricing}
        advice={advice}
        lines={lines}
        rates={rates}
        pickedRate={pickedRate}
        setPickedRate={setPickedRate}
        shippingLabel={shippingLabel}
        setShippingLabel={setShippingLabel}
        shippingAmount={shippingAmount}
        setShippingAmount={setShippingAmount}
        currency={currency}
      />
      <NotesCard note={note} setNote={setNote} customerNote={customerNote} setCustomerNote={setCustomerNote} />
      <EditorFooter
        error={error}
        editing={editing}
        status={initial?.status}
        saving={saving}
        canSave={lines.length > 0}
        onSave={save}
        onDelete={() => setConfirmingDelete(true)}
      />
      <ConfirmDialog
        open={confirmingDelete}
        title="Delete this draft?"
        confirmLabel="Delete"
        destructive
        onConfirm={del}
        onClose={() => setConfirmingDelete(false)}
      />
    </div>
  );
}
