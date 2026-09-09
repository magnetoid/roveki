import type { Editor, Component } from "grapesjs";
import { productMjml, productGridMjml, discountMjml, type CampaignProduct, type CommerceOpts } from "@/lib/campaigns/commerce-mjml";

/**
 * Registers the "Commerce" block category in the email designer: product card,
 * product grid, and discount code. The product blocks drop a marker section
 * carrying `data-roveki-pick`; the component:add hook opens the picker and
 * replaces the marker with snapshot MJML (cancel removes it). Keyed strictly
 * off the data attribute — component:add also fires for children, and only the
 * marker section carries it.
 */
export function registerCommerceBlocks(
  editor: Editor,
  opts: CommerceOpts & {
    requestProducts: (multi: boolean, insert: (ps: CampaignProduct[]) => void, cancel: () => void) => void;
  },
) {
  const placeholder = (kind: "single" | "multi", label: string) =>
    `<mj-section data-roveki-pick="${kind}" padding="16px 0"><mj-column><mj-text align="center" color="#9ca3af" font-size="13px">${label}</mj-text></mj-column></mj-section>`;

  editor.BlockManager.add("roveki-product", {
    label: "Product",
    category: "Commerce",
    content: placeholder("single", "Choosing a product…"),
    attributes: { title: "A product card from your store" },
    media: `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="7" width="16" height="13" rx="2"/><path d="M8 7V5a4 4 0 0 1 8 0v2"/></svg>`,
  });
  editor.BlockManager.add("roveki-product-grid", {
    label: "Product grid",
    category: "Commerce",
    content: placeholder("multi", "Choosing products…"),
    attributes: { title: "2–3 products side by side" },
    media: `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="5" width="8" height="14" rx="1.5"/><rect x="13" y="5" width="8" height="14" rx="1.5"/></svg>`,
  });
  editor.BlockManager.add("roveki-discount", {
    label: "Discount code",
    category: "Commerce",
    content: discountMjml(opts),
    attributes: { title: "A coupon block — type your existing code into it" },
    media: `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 9a2 2 0 0 0 0 6v3h16v-3a2 2 0 0 1 0-6V6H4Z"/><path d="M12 6v12" stroke-dasharray="2 3"/></svg>`,
  });

  editor.on("component:add", (cmp: Component) => {
    const kind = cmp.getAttributes()["data-roveki-pick"] as string | undefined;
    if (kind !== "single" && kind !== "multi") return;
    const multi = kind === "multi";
    opts.requestProducts(
      multi,
      (ps) => {
        if (!ps.length) {
          cmp.remove();
          return;
        }
        const mjml = multi ? productGridMjml(ps, opts) : productMjml(ps[0], opts);
        cmp.replaceWith(mjml);
      },
      () => cmp.remove(),
    );
  });
}
