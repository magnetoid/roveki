/**
 * price_order action — ask the store what these lines actually cost.
 *
 * The CRM can only estimate a total: it doesn't hold the store's tax rules and
 * can't evaluate a coupon, so its figure is wrong in both directions (a coupon
 * makes it too high, un-taxed delivery makes it too low). Rather than
 * reimplement WooCommerce's pricing — which would drift on every edge case —
 * this asks WooCommerce, which is the same authority that will price the real
 * order.
 *
 * It creates nothing: the plugin runs the store's own cart maths and empties the
 * cart again. That's why it goes out over the signed channel with `mutates:false`
 * — the write master-switch gates changes to the store, and asking a price
 * changes nothing, so gating pricing behind it would leave the feature dead in
 * the normal (writes-off) configuration.
 */
import { wpAction, WpActionUnavailable } from "./channel";

/** Minimum plugin build carrying the /order/price route. */
export const WP_PRICE_ORDER_MIN_PLUGIN_VERSION = "1.12.0";

export interface StorePrice {
  currency: string | null;
  /** Goods before any discount, including tax. */
  goods: number;
  /** Total discount (coupon), including tax. Zero when none applied. */
  discount: number;
  /** The delivery line as configured — excluding tax, as WooCommerce stores it. */
  delivery: number;
  /** Tax the store adds on top of that delivery line. */
  deliveryTax: number;
  /** All tax in the order, goods and delivery. */
  tax: number;
  /** What the customer will be asked to pay. */
  total: number;
  taxEnabled: boolean;
  /** Whether the store's catalogue prices already include tax. Decides how the
   * breakdown must be read: on a tax-exclusive store the tax is ON TOP of goods,
   * on an inclusive one it is already inside them. */
  pricesIncludeTax: boolean;
  /** True when the coupon on the quote was accepted by the store. A false here
   * with a coupon set means the store rejected it — the customer won't get it. */
  couponApplied: boolean;
  /** The store refused to price some quantity as asked (e.g. "sold individually",
   * or a stock cap) — the real order would carry a different quantity, so the
   * total below is not comparable to the quote. */
  quantityAdjusted: boolean;
  /** Delivery options the STORE rated for this exact address — zone, weight,
   * free-shipping thresholds and all. Empty when not requested, or when the
   * store could not rate them (a shipping method that assumes a front-end
   * context); the caller then falls back to the statically configured list. */
  shippingOptions: StoreShippingOption[];
  /** True when the store actually rated shipping. Distinguishes "no delivery is
   * available to this address" (a real answer the operator must see) from "we
   * did not ask" / "rating failed". */
  shippingRated: boolean;
}

export interface StoreShippingOption {
  /** WooCommerce's own rate id, e.g. "flat_rate:3". */
  id: string;
  label: string;
  cost: number;
  /** The rate's OWN tax — a method may be zero-rated or use a different tax
   * class from the goods, so this is not re-derivable from the cost. */
  tax: number;
}

export interface PriceRequest {
  items: { productId: number; variationId?: number | null; quantity: number }[];
  coupon?: string | null;
  shippingAmount?: number | null;
  shippingAddress?: Record<string, string | null | undefined> | null;
  /** The customer this order is for. Sent so the store evaluates the coupon (and
   * any customer/role-based pricing) against the person who will actually pay —
   * a coupon restricted to certain customers, or already used by them, gets the
   * opposite verdict when priced anonymously. */
  customerEmail?: string | null;
  /** Ask the store to rate delivery for `shippingAddress` and return the real
   * options. Off by default: rating runs third-party shipping methods, which is
   * the most front-end-assuming code in a typical store, so it happens only when
   * the operator asked for delivery options. */
  rateShipping?: boolean;
  /** Rate-limit bucket owner, so one operator can't starve everyone else. */
  userId?: number | null;
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Returns the store's own breakdown. Throws `WpActionUnavailable` when the
 * channel isn't usable or the store refused — callers fall back to the CRM's
 * estimate rather than blocking on it.
 */
export async function priceOrderWithStore(req: PriceRequest): Promise<StorePrice> {
  const items = req.items
    .filter((it) => Number.isInteger(it.productId) && it.productId > 0 && it.quantity > 0)
    .map((it) => ({
      product_id: it.productId,
      ...(it.variationId ? { variation_id: it.variationId } : {}),
      quantity: Math.max(1, Math.floor(it.quantity)),
    }));
  if (!items.length) throw new WpActionUnavailable("no_items", "Add a store product before pricing this order.");

  const res = await wpAction(
    "price_order",
    "order/price",
    {
      items,
      ...(req.coupon ? { coupon: req.coupon } : {}),
      ...(req.customerEmail ? { email: req.customerEmail } : {}),
      ...(req.shippingAmount != null ? { shipping_line: { cost: req.shippingAmount } } : {}),
      ...(req.shippingAddress ? { shipping: req.shippingAddress } : {}),
      ...(req.rateShipping ? { rate_shipping: true } : {}),
    },
    {
      minPluginVersion: WP_PRICE_ORDER_MIN_PLUGIN_VERSION,
      // Per-operator bucket: a shared one lets a single editor's re-checks lock
      // pricing for the whole team. Pricing is cheap for us but real work for the
      // store, so the cap stays modest.
      rateKey: `wp:action:price_order:${req.userId ?? "anon"}`,
      rate: [30, 60],
      mutates: false,
    },
  );

  const data = (res.data ?? {}) as Record<string, unknown>;
  if (!res.ok) {
    // The store's raw message can carry a PHP Throwable string — filesystem
    // paths, plugin class names. Pass through only our own known codes and
    // fall back to a generic sentence for anything else.
    const code = typeof data.code === "string" ? data.code : "";
    const safe: Record<string, string> = {
      unknown_product: "One of these products is no longer available in your store.",
      no_items: "There's nothing here your store can price.",
      not_purchasable: "One of these products can't be purchased right now — check stock in your store.",
      no_cart: "Your store's WooCommerce version is too old to price an order.",
      woo_inactive: "WooCommerce isn't active on the connected site.",
      stale_command: "That request expired before the store answered — try again.",
    };
    throw new WpActionUnavailable("store_rejected", safe[code] ?? "Your store couldn't price this order.");
  }
  return {
    currency: typeof data.currency === "string" ? data.currency : null,
    goods: num(data.goods),
    discount: num(data.discount),
    delivery: num(data.delivery),
    deliveryTax: num(data.delivery_tax),
    tax: num(data.tax),
    total: num(data.total),
    taxEnabled: data.tax_enabled !== false,
    pricesIncludeTax: data.prices_include_tax === true,
    couponApplied: data.coupon_applied === true,
    quantityAdjusted: data.quantity_adjusted === true,
    shippingOptions: parseShippingOptions(data.shipping_options),
    shippingRated: data.shipping_rated === true,
  };
}

/**
 * Trust nothing about the shape: this comes from a store whose plugin version we
 * do not control, and it is rendered straight into the delivery picker. A
 * malformed entry is dropped rather than allowed to become a £NaN option the
 * operator could put on a real order.
 */
function parseShippingOptions(raw: unknown): StoreShippingOption[] {
  if (!Array.isArray(raw)) return [];
  const out: StoreShippingOption[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const label = typeof o.label === "string" ? o.label.trim() : "";
    const id = typeof o.id === "string" ? o.id : "";
    // NOT `num()` here: it maps anything unparseable to 0, which would turn a
    // garbled cost into a FREE delivery option the operator could put on a real
    // order. Zero must mean the store said zero (free shipping is a real rate),
    // so an unreadable cost has to be rejected rather than defaulted.
    const rawCost = o.cost;
    const cost =
      typeof rawCost === "number" ? rawCost : typeof rawCost === "string" && rawCost.trim() !== "" ? Number(rawCost) : NaN;
    // A label is what the customer sees on their order; without one the line
    // would be unexplainable to them. A negative cost is not a delivery charge.
    if (!label || !id || !Number.isFinite(cost) || cost < 0) continue;
    out.push({ id, label: label.slice(0, 120), cost, tax: Math.max(0, num(o.tax)) });
  }
  return out;
}
