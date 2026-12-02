import type { Editor, Component } from "grapesjs";
import {
  productMjml,
  productGridMjml,
  discountMjml,
  footerMjml,
  type CampaignProduct,
  type CommerceOpts,
} from "@/lib/campaigns/commerce-mjml";
import { booksSectionMjml } from "@/lib/dynamic-newsletters/books";
import { MAX_BOOK_PICKS } from "@/lib/dynamic-newsletters/slots";

/**
 * The blocks that are ours rather than grapesjs-mjml's, plus the reading order
 * the designer's left rail lays every block out in.
 *
 * Product blocks drop a marker section carrying `data-roveki-pick`; the
 * component:add hook opens the picker and replaces the marker with snapshot
 * MJML (cancel removes it). Keyed strictly off the data attribute — component:add
 * also fires for children, and only the marker section carries it.
 */

/**
 * The eight tiles the rail shows first, in reading order, with the label each
 * one wears there.
 *
 * Relabelling is the point of the list. grapesjs-mjml calls its blocks "2
 * Columns" and "Raw", which describe MJML rather than the email someone is
 * building; and the three column variants are one idea, so only the two-column
 * one is promoted and the others move to "More blocks". Nothing is DELETED —
 * every block the plugin registers still appears in the rail, because a curated
 * palette that silently drops Social, Hero and Navbar is a smaller product, not
 * a tidier one.
 */
export const PRIMARY_BLOCKS: { id: string; label: string }[] = [
  { id: "mj-text", label: "Text" },
  { id: "mj-image", label: "Image" },
  { id: "mj-button", label: "Button" },
  { id: "mj-2-columns", label: "Columns" },
  { id: "roveki-product-grid", label: "Products" },
  // Dynamic newsletters plugin. Only registered while the plugin is on and only
  // in the campaign designer; the rail skips a tile that isn't registered.
  { id: "roveki-books", label: "Books for this reader" },
  { id: "mj-divider", label: "Divider" },
  { id: "roveki-footer", label: "Footer" },
  { id: "mj-raw", label: "HTML" },
];

/** Blocks that only mean something with a store behind them. */
export const PRODUCT_BLOCK_IDS: ReadonlySet<string> = new Set(["roveki-product-grid", "roveki-product", "roveki-discount"]);

/** The rail's primary tiles; the product blocks drop out while the store is off. */
export function primaryBlocks(productBlocks: boolean): { id: string; label: string }[] {
  return productBlocks ? PRIMARY_BLOCKS : PRIMARY_BLOCKS.filter((b) => !PRODUCT_BLOCK_IDS.has(b.id));
}

/** SVG glyphs are inline strings because GrapesJS renders block media as raw
 * HTML inside its own view — a React icon component never gets a chance to. */
const ICON = (paths: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6">${paths}</svg>`;

export interface DesignerBlockOpts extends CommerceOpts {
  /** Register the product grid, product card and discount blocks. False while
   * the Online store switch is off: they read the store's catalogue. */
  productBlocks: boolean;
  /** Brand name for the footer block's sender line. */
  brandName: string | null;
  /** Opens the product chooser for up to `max` products; `insert` replaces the
   * marker, `cancel` removes it. */
  requestProducts: (max: number, insert: (ps: CampaignProduct[]) => void, cancel: () => void) => void;
  /**
   * Which products went into the section that was just created. The settings
   * rail keeps these for the session so "Show prices" can re-generate the
   * block — the MJML snapshot itself does not carry them, and deliberately so
   * (see commerce-mjml.ts).
   */
  onProductsInserted?: (componentId: string, products: CampaignProduct[]) => void;
  /** Register the Dynamic newsletters "Books for this reader" block. */
  booksBlock?: boolean;
  /** Which books went into the books section that was just created. */
  onBooksInserted?: (componentId: string, products: CampaignProduct[]) => void;
  /** A second books block was dropped; it has been removed (one per email). */
  onSecondBooksBlock?: () => void;
}

export function registerDesignerBlocks(editor: Editor, opts: DesignerBlockOpts) {
  const placeholder = (kind: "single" | "multi" | "books", label: string) =>
    `<mj-section data-roveki-pick="${kind}" padding="16px 0"><mj-column><mj-text align="center" color="#9ca3af" font-size="13px">${label}</mj-text></mj-column></mj-section>`;

  // Category "" keeps these flat in the rail: the rail supplies its own
  // headings, and a collapsible "COMMERCE" title above a single tile is chrome
  // arguing with chrome.
  if (opts.productBlocks) {
    editor.BlockManager.add("roveki-product-grid", {
      label: "Products",
      category: "",
      content: placeholder("multi", "Choosing products…"),
      // The tinted tile. Marked with a data attribute rather than a class because
      // GrapesJS applies `attributes` verbatim to the block element, and a `class`
      // key there would replace `gjs-block` itself.
      attributes: { title: "1–3 products from your store, side by side", "data-roveki-accent": "true" },
      media: ICON(`<rect x="3" y="5" width="8" height="14" rx="1.5"/><rect x="13" y="5" width="8" height="14" rx="1.5"/>`),
    });
    editor.BlockManager.add("roveki-product", {
      label: "Product card",
      category: "",
      content: placeholder("single", "Choosing a product…"),
      attributes: { title: "One product card from your store" },
      media: ICON(`<rect x="4" y="7" width="16" height="13" rx="2"/><path d="M8 7V5a4 4 0 0 1 8 0v2"/>`),
    });
  }
  if (opts.booksBlock) {
    editor.BlockManager.add("roveki-books", {
      label: "Books for this reader",
      category: "",
      content: placeholder("books", "Choosing books…"),
      attributes: {
        title: "Up to 12 books you choose. Each reader sees 3 they don't own yet.",
        "data-roveki-accent": "true",
      },
      media: ICON(`<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5Z"/><path d="M13 4h5.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H13Z"/>`),
    });
  }
  if (opts.productBlocks) {
    editor.BlockManager.add("roveki-discount", {
      label: "Discount code",
      category: "",
      content: discountMjml(opts),
      attributes: { title: "A coupon block — type your existing code into it" },
      media: ICON(`<path d="M4 9a2 2 0 0 0 0 6v3h16v-3a2 2 0 0 1 0-6V6H4Z"/><path d="M12 6v12" stroke-dasharray="2 3"/>`),
    });
  }
  editor.BlockManager.add("roveki-footer", {
    label: "Footer",
    category: "",
    content: footerMjml({ brandName: opts.brandName }),
    attributes: {
      title: "Sender name and postal address. The unsubscribe link is added at send time, so this block does not carry one.",
    },
    media: ICON(`<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 15h18"/><path d="M8 18h8"/>`),
  });

  // The rail reads block labels straight off the BlockManager, so the renames
  // happen here rather than in the rail: a label the palette shows and a label
  // the layer tree shows should not be two different strings.
  for (const { id, label } of primaryBlocks(opts.productBlocks)) editor.BlockManager.get(id)?.set({ label });

  editor.on("component:add", (cmp: Component) => {
    const kind = cmp.getAttributes()["data-roveki-pick"] as string | undefined;
    if (kind === "books") {
      // One books block per email: the saved body has one set of book slots.
      const existing = editor.getWrapper()?.find('[data-roveki-kind="books"]') ?? [];
      if (existing.length > 0) {
        cmp.remove();
        opts.onSecondBooksBlock?.();
        return;
      }
      opts.requestProducts(
        MAX_BOOK_PICKS,
        (ps) => {
          if (!ps.length) {
            cmp.remove();
            return;
          }
          const made = cmp.replaceWith(booksSectionMjml(ps, opts));
          const section = Array.isArray(made) ? made[0] : made;
          if (section) opts.onBooksInserted?.(section.getId(), ps);
        },
        () => cmp.remove(),
      );
      return;
    }
    if (kind !== "single" && kind !== "multi") return;
    const multi = kind === "multi";
    opts.requestProducts(
      multi ? 3 : 1,
      (ps) => {
        if (!ps.length) {
          cmp.remove();
          return;
        }
        const mjml = multi ? productGridMjml(ps, opts) : productMjml(ps[0], opts);
        const made = cmp.replaceWith(mjml);
        const section = Array.isArray(made) ? made[0] : made;
        if (section) opts.onProductsInserted?.(section.getId(), ps);
      },
      () => cmp.remove(),
    );
  });
}
