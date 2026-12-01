import { escapeHtml } from "@/lib/html";
import { appLocale } from "@/lib/format";

/**
 * The designer's own MJML blocks (pure, client-safe) — the ones no email
 * builder ships with because they are about THIS store. Product data is
 * snapshotted into plain MJML at insert time: no custom GrapesJS component
 * types, so saved designs reopen forever, the MJML→HTML compile is untouched,
 * and send-time click-tracking rewrites the product links like any other <a>.
 * WooCommerce stays strictly read-only: products come from the local synced
 * table, and the discount block is a styled placeholder the staff type an
 * EXISTING code into — we never create coupons.
 */

/**
 * Marker attribute on the block's outer mj-section, so the settings rail can
 * recognise its own blocks after a design has been closed and reopened — the
 * snapshot above means nothing else on the canvas distinguishes a product grid
 * from any other three-column section.
 *
 * A `data-` attribute rather than `css-class`, which would be the tidier MJML:
 * GrapesJS's selector manager serialises a component's classes back into
 * `css-class`, so the first person to add a class to the section would silently
 * erase the marker. MJML ignores attributes it does not know (the compile runs
 * at validationLevel "soft"), and a stray data attribute on a table is inert in
 * every mail client.
 */
export const KIND_ATTR = "data-roveki-kind";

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
  /** Emit the price line. Defaults to on; the settings rail turns it off by
   * re-generating the block from the same picks, which is the only way to
   * change a snapshot after the fact. */
  showPrices?: boolean;
}

/** "£12.50" — display formatting only (SQL owns arithmetic). A value that is
 * not a number comes back unchanged, which is what lets the books block put a
 * `{book_N_price}` token where a price goes. */
export function formatPrice(value: string, currency: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  try {
    return new Intl.NumberFormat(appLocale(), { style: "currency", currency, minimumFractionDigits: 2 }).format(n);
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
      `<span style="text-decoration:line-through;color:#9ca3af;">${formatPrice(p.regularPrice!, o.currency)}</span>` +
      ` <span style="color:${o.brandColor};font-weight:700;">${formatPrice(p.price, o.currency)}</span>`
    );
  }
  return `<span style="font-weight:700;">${formatPrice(p.price, o.currency)}</span>`;
}

/** One product column body (shared by the single card and the grid). */
function productColumn(p: CampaignProduct, o: CommerceOpts): string {
  const name = escapeHtml(p.name);
  const withPrice = Boolean(p.price) && o.showPrices !== false;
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
    (withPrice
      ? `        <mj-text align="center" font-size="14px" color="#374151" padding="6px 0 0">${priceHtml(p, o)}</mj-text>\n`
      : "") +
    button +
    `      </mj-column>\n`
  );
}

/** A single product card as one mj-section. */
export function productMjml(p: CampaignProduct, o: CommerceOpts): string {
  return `<mj-section ${KIND_ATTR}="products" padding="16px 0">\n${productColumn(p, o)}</mj-section>`;
}

/** A 1–3 column product grid as one mj-section (MJML stacks columns on mobile).
 * `kind` marks whose block it is: the plain Products block, or the Dynamic
 * newsletters "Books for this reader" block, which draws the same grid. */
export function productGridMjml(ps: CampaignProduct[], o: CommerceOpts, kind: "products" | "books" = "products"): string {
  const cols = ps.slice(0, 3).map((p) => productColumn(p, o)).join("");
  return `<mj-section ${KIND_ATTR}="${kind}" padding="16px 0">\n${cols}</mj-section>`;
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

/**
 * A closing footer: who sent this, and from where.
 *
 * The address is a PLACEHOLDER the staff type over, not a value we fill,
 * because there is nowhere to fill it from — settings hold a brand name, a
 * logo and a colour, but no postal address. That is the part of a marketing
 * footer the law actually requires (CAN-SPAM §5, PECR/GDPR sender identity),
 * so the block states the gap in the copy rather than shipping a footer that
 * looks complete and is not.
 *
 * It deliberately carries no unsubscribe link. decorateEmailHtml() appends one
 * at SEND time whenever the body has no /unsubscribe/ URL and sets the RFC 8058
 * headers; there is no authorable token for it, so a link written here would be
 * either a duplicate or a dead one.
 */
export function footerMjml(o: { brandName: string | null }): string {
  const who = escapeHtml(o.brandName?.trim() || "Your company name");
  return (
    `<mj-section ${KIND_ATTR}="footer" padding="24px 0 8px" border-top="1px solid #e5e7eb">\n` +
    `      <mj-column>\n` +
    `        <mj-text align="center" font-size="12px" font-weight="600" color="#6b7280" padding="0">${who}</mj-text>\n` +
    `        <mj-text align="center" font-size="12px" color="#9ca3af" padding="6px 0 0">Street address · City · Postcode · Country</mj-text>\n` +
    `      </mj-column>\n` +
    `    </mj-section>`
  );
}
