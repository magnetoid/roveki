/**
 * Shapes the draft editor passes between its sections, and the pure helpers
 * that go with them. No React here, so a section component can be read
 * without loading the editor that composes it.
 */

export interface Line {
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
export interface Product {
  id: number;
  name: string;
  price: string | null;
  sku: string | null;
}
export interface StorePriceView {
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
export interface ShippingAdviceView {
  amount: number | null;
  label: string;
  reasoning: string;
  uncertain: boolean;
}
/** A delivery option the STORE rated for this quote's address. */
export interface StoreShippingOption {
  id: string;
  label: string;
  cost: number;
  tax: number;
}
export interface ShippingRate {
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


/** Trimmed address, or null when every field is blank (no address at all). */
export function addressPayload(a: Record<string, string>): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(a)) {
    const t = (v ?? "").trim();
    if (t) out[k] = k === "country" ? t.toUpperCase().slice(0, 2) : t;
  }
  return Object.keys(out).length ? out : null;
}

/** Delivery-address fields, matching what WooCommerce stores on an order. */
export const ADDRESS_FIELDS = [
  { key: "first_name", label: "First name", w: "w-36" },
  { key: "last_name", label: "Last name", w: "w-36" },
  { key: "address_1", label: "Address", w: "w-64" },
  { key: "address_2", label: "Address line 2", w: "w-48" },
  { key: "city", label: "Town / city", w: "w-40" },
  { key: "postcode", label: "Postcode", w: "w-32" },
  { key: "country", label: "Country (2-letter)", w: "w-28" },
  { key: "phone", label: "Phone", w: "w-40" },
] as const;

let seq = 0;
/** A stable React key per line. Not the product id — two lines can hold the
 * same product, and a custom line has no id at all. */
export const rowKey = () => `l${seq++}`;
