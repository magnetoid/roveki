/**
 * create_order action — turn a CRM draft into a native *pending* WooCommerce
 * order with a customer pay-link, via the signed WP action channel (ADR 0026).
 *
 * The app sends only product ids + quantities (and optional email / coupon /
 * note) — never prices. The store is the pricing authority: the plugin looks up
 * each product, calculates shipping/tax natively, and returns the pay-link. A
 * forged command can at worst create an *unpaid* pending order for real
 * catalogue products; no payment is taken and no revenue can be fabricated.
 */
import { wpAction, WpActionUnavailable, type WpActionResult } from "./channel";
import type { DraftView } from "@/lib/crm/order-drafts";

/** Minimum plugin build for the create-order route. 1.11.0 is required because it
 * (a) signs its check-in, which is how the channel proves the store's identity,
 * (b) builds the order before transitioning it, so stock reduction and the
 * customer email fire correctly for non-pending statuses, and (c) applies the
 * delivery line. (c) is the reason this is a HARD minimum rather than a
 * preference: an older plugin ignores `shipping_line` silently, and the customer
 * would be charged for goods only — the exact undercharge the feature exists to
 * prevent. Better a clear "update the plugin" than a quietly wrong invoice. */
export const WP_CREATE_ORDER_MIN_PLUGIN_VERSION = "1.10.0";

/** Applying a delivery line needs 1.11.0. An older plugin ignores `shipping_line`
 * silently, and the customer would be charged for goods only — so a quote that
 * carries delivery requires the newer build, while one that doesn't is unaffected
 * and keeps working on 1.10.0. */
export const WP_SHIPPING_LINE_MIN_PLUGIN_VERSION = "1.11.0";

/** The plugin build THIS quote needs, given what it carries. */
export function requiredPluginVersion(draft: Pick<DraftView, "shippingLabel" | "shippingAmount">): string {
  return draft.shippingLabel && draft.shippingAmount != null
    ? WP_SHIPPING_LINE_MIN_PLUGIN_VERSION
    : WP_CREATE_ORDER_MIN_PLUGIN_VERSION;
}

/** Initial WooCommerce status the operator may create the order as. 'pending'
 * (awaiting payment → the pay-link is the point) is the default; the store
 * validates against the same allow-list and falls back to pending. */
export const CREATE_ORDER_STATUSES = ["pending", "on-hold", "processing", "completed"] as const;
export type CreateOrderStatus = (typeof CREATE_ORDER_STATUSES)[number];

export interface CreateOrderItem {
  product_id: number;
  variation_id?: number;
  quantity: number;
}

export interface CreatedOrder {
  orderId: number;
  orderNumber: string | null;
  payUrl: string | null;
  /** True when the plugin returned an order it had already created for this draft. */
  reused: boolean;
  /** True when the store returned a pay-link on a different origin than the store
   * itself, so we refused to keep it. A pay-link is what staff forward to a
   * customer to enter card details — an unexpected domain is never worth passing on. */
  payUrlRejected?: boolean;
}

/**
 * Build the store command body from a draft. Only lines carrying a Woo product id
 * become order lines — the store owns pricing, so custom/ad-hoc lines (a name but
 * no product id) are dropped here rather than injecting an app-chosen price into a
 * real order.
 */
export function buildCreateOrderPayload(draft: DraftView, status: CreateOrderStatus = "pending") {
  const items: CreateOrderItem[] = draft.items
    .filter((it) => it.productId != null)
    .map((it) => ({
      product_id: it.productId as number,
      ...(it.variationId != null ? { variation_id: it.variationId } : {}),
      quantity: Math.max(1, Math.floor(it.quantity || 1)),
    }));
  // Delivery is the one price the CRM does send, and only because the store
  // cannot compute it here: rating shipping needs a cart, which a REST request
  // has no equivalent of. The amount is one the operator picked from the store's
  // OWN configured rates, relayed verbatim — without it the pay-link would
  // silently charge for goods alone.
  const shipAmount = draft.shippingAmount != null ? Number(draft.shippingAmount) : null;
  const shipping_line =
    draft.shippingLabel && shipAmount != null && Number.isFinite(shipAmount)
      ? { label: draft.shippingLabel, cost: shipAmount.toFixed(2) }
      : null;
  // The customer's address, so the order is complete and tax is computed against
  // them rather than the store's base address.
  const address = draft.shippingAddress ?? null;
  return {
    draftId: draft.id,
    status,
    email: draft.customerKey ?? null,
    customer_note: draft.customerNote ?? null,
    coupon: draft.couponCode ?? null,
    shipping_line,
    ...(address ? { billing: address, shipping: address } : {}),
    items,
  };
}

/**
 * Create (or reuse) the pending store order for a draft. Throws
 * `WpActionUnavailable` when the channel is unusable, when the draft has no
 * catalogue products, or when the store rejects the command — so the caller can
 * surface a graceful message and leave the draft untouched.
 */
export async function createWooOrderFromDraft(
  draft: DraftView,
  opts: { status?: CreateOrderStatus } = {},
): Promise<CreatedOrder> {
  // Refuse a MIXED draft rather than silently drop custom lines: the store prices
  // only catalogue products, so a draft carrying a custom (product-id-less) line
  // would create a pay-link that undercharges vs the quote. Make the operator
  // resolve it explicitly (remove the custom line or turn it into a product).
  const customLines = draft.items.filter((it) => it.productId == null && !!it.name?.trim());
  if (customLines.length > 0) {
    throw new WpActionUnavailable(
      "has_custom_lines",
      "This draft has custom lines that can't be sent to the store — remove them or replace them with catalogue products before creating the order.",
    );
  }

  const payload = buildCreateOrderPayload(draft, opts.status ?? "pending");
  if (payload.items.length === 0) {
    throw new WpActionUnavailable(
      "no_catalogue_items",
      "This draft has no store products to order — add at least one product line.",
    );
  }

  const res: WpActionResult = await wpAction("create_order", "order", payload, {
    minPluginVersion: requiredPluginVersion(draft),
    rateKey: "wp:create_order",
    rate: [20, 60],
  });

  const data = (res.data ?? {}) as Record<string, unknown>;
  if (!res.ok || typeof data.order_id !== "number") {
    const msg = typeof data.message === "string" ? data.message : `store returned HTTP ${res.status}`;
    // A 4xx is the store REFUSING the command — nothing was created, so the caller
    // may safely release its claim and let the operator retry. A 5xx (or a 2xx
    // without an order id) is AMBIGUOUS: the plugin creates the order and stamps
    // the draft id before it builds the lines, so a fatal partway through leaves a
    // real order behind. Say so, and let the caller keep the draft claimed rather
    // than inviting a retry that would create a second order for one quote.
    const ambiguous = res.status >= 500 || res.status === 0 || res.ok;
    throw new WpActionUnavailable(
      ambiguous ? "store_ambiguous" : "store_rejected",
      `Couldn't create the order in the store: ${msg}`,
    );
  }

  // The pay-link must live on the store we commanded. The write target is already
  // the admin-configured store URL, so this is defence in depth — but a payment
  // link is the one value staff hand to a customer to type card details into, so
  // an off-origin one is dropped rather than forwarded.
  const rawPayUrl = typeof data.pay_url === "string" ? data.pay_url : null;
  const storeOrigin = safeOrigin(res.targetUrl);
  const payOrigin = safeOrigin(rawPayUrl);
  const payUrlOk = !rawPayUrl || (!!storeOrigin && payOrigin === storeOrigin);

  return {
    orderId: data.order_id,
    orderNumber:
      typeof data.order_number === "string"
        ? data.order_number
        : data.order_number != null
          ? String(data.order_number)
          : null,
    payUrl: payUrlOk ? rawPayUrl : null,
    reused: data.reused === true,
    ...(payUrlOk ? {} : { payUrlRejected: true }),
  };
}

/** Origin of a URL string, or null when it isn't a parseable absolute URL. */
function safeOrigin(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
