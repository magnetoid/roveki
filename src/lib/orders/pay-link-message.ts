/**
 * Default wording for "send the customer their pay-link".
 *
 * Pure and dependency-free on purpose: the composer pre-fills the operator's
 * editor with EXACTLY the text the server would send, so what they review is
 * what goes out.
 *
 * It deliberately quotes NO amount. The CRM's own figure is an estimate — the
 * store adds shipping tax and applies coupons when it builds the order — so a
 * total in the message could contradict the total on the payment page it links
 * to. The pay page is the authority; the message just gets them there. An
 * operator who knows the real figure can still type it in.
 */
export type PayLinkChannel = "email" | "sms";

export interface PayLinkContext {
  /** WooCommerce order id — what the customer sees on the payment page. */
  orderId: number;
  payUrl: string;
  customerName?: string | null;
  /** White-label brand, for the sign-off. Omitted when unset rather than
   * signing off with a dangling "Thanks," and nothing. */
  brandName?: string | null;
}

/** First name only — "Hi Marko" reads like a person wrote it, "Hi Marko
 * Tiosavljevic" reads like a mail merge. Falls back to a neutral greeting. */
function greeting(name?: string | null): string {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  // An email address in the name slot is not a name — don't greet someone as
  // "Hi marko@example.com".
  return first && !first.includes("@") ? `Hi ${first},` : "Hi there,";
}

/**
 * Every http(s) link in the message must live on the store's own payment origin.
 *
 * A "does the body contain the pay-link" substring test does NOT establish that,
 * because a redirector can *contain* it: `https://evil.test/r?u=<payUrl>` passes
 * a substring check while sending the customer somewhere else entirely. Returns
 * the offending links so the caller can name them.
 *
 * Fails CLOSED: if the store's own link can't be parsed we refuse everything
 * rather than wave the message through unchecked.
 */
export function foreignLinks(body: string, payUrl: string): string[] {
  let origin: string;
  try {
    origin = new URL(payUrl).origin;
  } catch {
    return ["(the stored payment link is unreadable)"];
  }
  const found = body.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [];
  return found.filter((u) => {
    try {
      return new URL(u).origin !== origin;
    } catch {
      return true;
    }
  });
}

/**
 * WooCommerce only lets a customer pay an order that still *needs* payment —
 * `WC_Order::needs_payment()` is true for `pending` and `failed`. For anything
 * else (already processing/completed, cancelled, refunded, and on-hold too) the
 * order-pay page refuses, so sending the link just wastes the customer's time
 * and makes us look broken.
 */
export function isPayableStatus(status?: string | null): boolean {
  const s = (status ?? "").trim().toLowerCase().replace(/^wc-/, "");
  return s === "pending" || s === "failed";
}

export function payLinkSubject(ctx: PayLinkContext): string {
  return `Your order #${ctx.orderId} — payment link`;
}

export function payLinkBody(ctx: PayLinkContext, channel: PayLinkChannel): string {
  if (channel === "sms") {
    // One line, no blank lines: SMS clients show the whole body in the preview,
    // and every wasted character eats into the segment.
    const from = ctx.brandName?.trim() ? ` (${ctx.brandName.trim()})` : "";
    return `Your order #${ctx.orderId}${from} is ready to pay: ${ctx.payUrl}`;
  }
  const signoff = ctx.brandName?.trim() ? `Thanks,\n${ctx.brandName.trim()}` : "Thanks,";
  return [
    greeting(ctx.customerName),
    "",
    `Here's the payment link for your order #${ctx.orderId}:`,
    "",
    ctx.payUrl,
    "",
    "The order is held for you until payment goes through. If anything looks wrong, just reply to this message.",
    "",
    signoff,
  ].join("\n");
}
