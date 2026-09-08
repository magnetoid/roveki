import { escapeHtml } from "@/lib/html";

/**
 * Commerce blocks for the email designer (pure, client-safe). Product data is
 * snapshotted into plain MJML at insert time — no custom GrapesJS component
 * types, so saved designs reopen forever, the MJML→HTML compile is untouched,
 * and send-time click-tracking rewrites the product links like any other <a>.
 * WooCommerce stays strictly read-only: products come from the local synced
 * table, and the discount block is a styled placeholder the staff type an
 * EXISTING code into — we never create coupons.
 */

export interface CampaignProduct {
  id: number;
  name: string;
  price: string | null;
  regularPrice: string | null;
  sku: string | null;
  imageUrl: string | null;
  permalink: string | null;
}

export interface CommerceOpts {
  brandColor: string;
  /** ISO currency code for price lines (e.g. "GBP"). */
  currency: string;
}

/** "£12.50" — client-side display formatting only (SQL owns arithmetic). */
function priceLabel(value: string, currency: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency, minimumFractionDigits: 2 }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

/** Price line: strikethrough regular + accent sale price when discounted. */
function priceHtml(p: CampaignProduct, o: CommerceOpts): string {
  if (!p.price) return "";
  const sale = Number(p.regularPrice ?? "") > Number(p.price);
  if (sale) {
    return (
      `<span style="text-decoration:line-through;color:#9ca3af;">${priceLabel(p.regularPrice!, o.currency)}</span>` +
      ` <span style="color:${o.brandColor};font-weight:700;">${priceLabel(p.price, o.currency)}</span>`
    );
  }
  return `<span style="font-weight:700;">${priceLabel(p.price, o.currency)}</span>`;
}

/** One product column body (shared by the single card and the grid). */
function productColumn(p: CampaignProduct, o: CommerceOpts): string {
  const name = escapeHtml(p.name);
  const img = p.imageUrl
    ? `        <mj-image src="${escapeHtml(p.imageUrl)}" alt="${name}" ${p.permalink ? `href="${escapeHtml(p.permalink)}" ` : ""}border-radius="8px" padding="0 0 12px" />\n`
    : "";
  const button = p.permalink
    ? `        <mj-button background-color="${o.brandColor}" color="#ffffff" border-radius="8px" href="${escapeHtml(p.permalink)}" font-weight="600" inner-padding="10px 22px" padding="12px 0 0">Shop now</mj-button>\n`
    : "";
  return (
    `      <mj-column>\n` +
    img +
    `        <mj-text align="center" font-size="15px" font-weight="600" color="#111827" padding="0">${name}</mj-text>\n` +
    (p.price
      ? `        <mj-text align="center" font-size="14px" color="#374151" padding="6px 0 0">${priceHtml(p, o)}</mj-text>\n`
      : "") +
    button +
    `      </mj-column>\n`
  );
}

/** A single product card as one mj-section. */
export function productMjml(p: CampaignProduct, o: CommerceOpts): string {
  return `<mj-section padding="16px 0">\n${productColumn(p, o)}</mj-section>`;
}

/** A 2–3 column product grid as one mj-section (MJML stacks columns on mobile). */
export function productGridMjml(ps: CampaignProduct[], o: CommerceOpts): string {
  const cols = ps.slice(0, 3).map((p) => productColumn(p, o)).join("");
  return `<mj-section padding="16px 0">\n${cols}</mj-section>`;
}

/** Dashed-border coupon block with an editable placeholder code. The code is
 * plain text the staff replace inline — never generated, never written to Woo. */
export function discountMjml(o: Pick<CommerceOpts, "brandColor">): string {
  return (
    `<mj-section padding="16px 0" border="2px dashed ${o.brandColor}" border-radius="10px">\n` +
    `      <mj-column>\n` +
    `        <mj-text align="center" font-size="13px" letter-spacing="1px" text-transform="uppercase" color="#6b7280" padding="0">Your discount code</mj-text>\n` +
    `        <mj-text align="center" font-size="26px" font-weight="800" letter-spacing="2px" color="${o.brandColor}" padding="8px 0">YOURCODE20</mj-text>\n` +
    `        <mj-text align="center" font-size="12px" color="#6b7280" padding="0">Use it at checkout — edit this text to your real code and terms.</mj-text>\n` +
    `      </mj-column>\n` +
    `    </mj-section>`
  );
}
