"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Block, Component, Editor } from "grapesjs";
import { ArrowLeftIcon, CopyIcon, EyeIcon, LoaderCircleIcon, SaveIcon, SendIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { renderTemplate } from "@/lib/messaging/templates";
import { starterMjml, type EmailBrand } from "@/lib/campaigns/email-theme";
import { productGridMjml, KIND_ATTR, type CampaignProduct, type CommerceOpts } from "@/lib/campaigns/commerce-mjml";
import { SAMPLE_MERGE_VARS, mergeFieldsFor } from "@/lib/campaigns/merge-fields";
import { sendReadiness } from "@/lib/campaigns/designer-copy";
import {
  booksSectionMjml,
  booksTokenSectionMjml,
  hasBooksSection,
  swapBooksSection,
} from "@/lib/dynamic-newsletters/books";
import { movePick } from "@/lib/dynamic-newsletters/rail";
import { lockBooksSection } from "@/lib/dynamic-newsletters/lock";
import { MAX_BOOK_PICKS } from "@/lib/dynamic-newsletters/slots";
import { registerDesignerBlocks, primaryBlocks } from "./designer/commerce-blocks";
import { ProductPicker } from "./designer/product-picker";
import { BlocksRail } from "./designer/blocks-rail";
import { Segmented, SettingsRail, type RailTab, type SelectedBlock } from "./designer/settings-rail";
import "grapesjs/dist/css/grapes.min.css";
import "../../styles/grapesjs-theme.css";
import { appCurrency } from "@/lib/format";
import { useStoreOn } from "@/components/plugins-provider";

/** Placeholder shown in the mj-image block until a real image is chosen. */
const PLACEHOLDER_IMG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='600' height='240'><rect width='100%' height='100%' fill='#e5e7eb'/><text x='50%' y='50%' fill='#9ca3af' font-family='sans-serif' font-size='20' text-anchor='middle' dominant-baseline='middle'>Image</text></svg>",
  );

/** A friendly starter so a brand-new design isn't a blank canvas. */
const STARTER_MJML = `<mjml>
  <mj-body width="600px">
    <mj-section padding="24px 0">
      <mj-column>
        <mj-text font-size="24px" font-weight="700" color="#111827">Your headline here</mj-text>
        <mj-text font-size="14px" line-height="1.7" color="#374151">Write your message here. Drag blocks from the panel to build your email — text, images, buttons, columns, dividers, social icons and more.</mj-text>
        <mj-button background-color="#2563eb" color="#ffffff" border-radius="8px" href="https://example.com" padding="16px 0">Call to action</mj-button>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`;

/** The page frame the starters are authored at, and the answer the Brand card
 * falls back to when a design predates the mj-body width attribute. */
const DEFAULT_BODY_WIDTH = "600px";

/** Best-effort import of a pre-MJML campaign body: raw HTML is passed through
 * (mj-raw), plain text becomes an mj-text paragraph. Old designs re-open editable
 * enough to replace; on save they become clean MJML. */
function legacyToMjml(body: string): string {
  const isHtml = /<[a-z][\s\S]*>/i.test(body);
  const inner = isHtml
    ? `<mj-raw>${body}</mj-raw>`
    : `<mj-section><mj-column><mj-text font-size="14px" line-height="1.7">${body.replace(/\n/g, "<br/>")}</mj-text></mj-column></mj-section>`;
  return `<mjml><mj-body width="600px">${inner}</mj-body></mjml>`;
}

/** Inject the dark-mode meta tags email clients read (Apple Mail / Outlook.com
 * honour these; the MJML compiler already emits the responsive, Outlook-safe body). */
function injectEmailHead(html: string): string {
  if (!/<head[\s>]/i.test(html) || /name=["']color-scheme["']/i.test(html)) return html;
  const meta =
    '<meta name="color-scheme" content="light dark">' +
    '<meta name="supported-color-schemes" content="light dark">';
  return html.replace(/<\/head>/i, `${meta}</head>`);
}

/**
 * The block the settings rail should describe.
 *
 * Clicking inside a product grid selects the mj-text you clicked, not the
 * section that owns it, so the search walks UP to the nearest block of ours.
 * Bounded because an MJML tree is four or five levels deep and an unbounded
 * parent walk over a corrupt tree is a hang, not an error.
 */
function ownBlockAncestor(
  start: Component | undefined,
): { node: Component; kind: "products" | "footer" | "books" } | null {
  let node: Component | undefined = start;
  for (let hops = 0; node && hops < 12; hops++) {
    const kind = node.getAttributes()[KIND_ATTR];
    if (kind === "products" || kind === "footer" || kind === "books") return { node, kind };
    node = node.parent();
  }
  return null;
}

/**
 * Full-screen GrapesJS + MJML email designer, in three panes: the block palette
 * and personalization fields on the left, the canvas in the middle, and on the
 * right what the selected block is, what the brand gives it and whether the
 * campaign can be sent.
 *
 * The panes are OURS. GrapesJS ships a single tabbed panel holding Blocks,
 * Style, Settings and Layers; every manager is mounted into our own elements
 * instead (`appendTo`) and the stock panel is hidden by grapesjs-theme.css.
 * The panel definitions are left in place rather than removed: grapesjs-mjml
 * adds its device and undo buttons during init, and Panels.addButton on a
 * missing panel drops them silently, which is a confusing way to find out.
 *
 * Rendered on a chrome-free route (AppShell bypasses its sidebar/header for
 * `/campaigns/*​/design`) so it owns the whole viewport.
 *
 * GrapesJS touches `document` on init, so it's imported and initialised inside
 * an effect (never during SSR). The design is authored in MJML — the compiler
 * emits responsive, Outlook-safe, bulletproof HTML — and saved two ways: `body`
 * gets the compiled HTML that actually sends, `designDoc` gets the GrapesJS
 * project JSON so the design re-opens editable.
 */
export function CampaignDesigner({
  id,
  name,
  subject,
  body,
  doc,
  canSaveTemplate,
  saveUrl,
  exitHref,
  backLabel,
  testUrl,
  subLabel,
  contentSaved,
  brand,
  currency,
  bookBlock,
}: {
  id: number;
  name: string;
  subject: string;
  body: string;
  /** GrapesJS/MJML project JSON from a prior save — re-opens the design editable. */
  doc: unknown | null;
  /** Manager+ — only they can save the design as a reusable template. */
  canSaveTemplate: boolean;
  /** PATCH target for the compiled `{ body, designDoc }`. Defaults to the
   * campaign endpoint; the template designer points it at /api/templates/[id]. */
  saveUrl?: string;
  /** Back-link target. Defaults to the campaign detail page. */
  exitHref?: string;
  /** Back-link LABEL. Computed by the server alongside `exitHref` from the same
   * fixed allow-list — a label derived from a reflected `?from` would be the
   * same open-redirect surface the href already guards against. */
  backLabel?: string;
  /** POST target for "Send test". Pass null to hide the button (templates have
   * no per-record test send). Defaults to the campaign test endpoint. */
  testUrl?: string | null;
  /** What this design IS — the chip beside the name ("Email design"). */
  subLabel?: string;
  /**
   * Whether the SAVED body is non-empty, i.e. greenFor(draft).content. Campaigns
   * only: the template and automation designers have no wizard to report a
   * Content gate for, so they leave it undefined and the send-readiness note is
   * absent rather than asserting a step that does not exist for them.
   */
  contentSaved?: boolean;
  /** Brand accent/logo — seeds the blank-canvas starter only (existing designs
   * are never restyled). */
  brand?: EmailBrand;
  /** ISO currency for the commerce blocks' price lines (default GBP). */
  currency?: string;
  /**
   * Campaigns only — the Dynamic newsletters books block. `enabled` (the plugin
   * is on) shows the tile; the saved picks seed the rail. Passed even while the
   * plugin is off, so a design that already has the block keeps saving its
   * {book_N_*} tokens. Undefined in the template and automation designers.
   */
  bookBlock?: { enabled: boolean; picks: CampaignProduct[]; showPrices: boolean };
}) {
  const savePath = saveUrl ?? `/api/campaigns/${id}`;
  const exitTo = exitHref ?? `/campaigns/${id}`;
  const testPath = testUrl === undefined ? `/api/campaigns/${id}/test` : testUrl;
  const router = useRouter();
  const holderRef = useRef<HTMLDivElement>(null);
  const blocksRef = useRef<HTMLDivElement>(null);
  const moreBlocksRef = useRef<HTMLDivElement>(null);
  const styleRef = useRef<HTMLDivElement>(null);
  const traitRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  /**
   * Which products produced a given section, for this session only. The MJML
   * snapshot deliberately does not carry them (commerce-mjml.ts), so this is
   * the only thing that lets "Show prices" re-generate a block — and once the
   * design has been closed and reopened the rail says so instead of pretending.
   */
  const picksRef = useRef(new Map<string, { products: CampaignProduct[]; showPrices: boolean }>());
  /**
   * The books block's picks, in the author's order. Kept in a ref as well as
   * state because the GrapesJS hooks are bound once at init and would
   * otherwise read the picks as they were then.
   */
  const initialBooks = { picks: bookBlock?.picks ?? [], showPrices: bookBlock?.showPrices ?? true };
  const booksRef = useRef(initialBooks);
  const [books, setBooksState] = useState(initialBooks);
  /** The Online store switch, read once when the editor is built. While it is
   * off the product grid, product card and discount blocks are not offered. */
  const storeOnRef = useRef(useStoreOn());
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [savingTpl, setSavingTpl] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  const [tplName, setTplName] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewHtml, setPreviewHtml] = useState("");
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [previewDark, setPreviewDark] = useState(false);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [tab, setTab] = useState<RailTab>("style");
  const [selected, setSelected] = useState<SelectedBlock | null>(null);
  const [bodyWidth, setBodyWidth] = useState(DEFAULT_BODY_WIDTH);
  // The note describes the SAVED campaign, so it starts from the server's answer
  // and only moves when a save succeeds.
  const [bodySaved, setBodySaved] = useState(contentSaved ?? false);
  // Product picker for the Commerce blocks — opened by the block-drop hook and
  // by the rail's "change products", resolved back into the canvas via the
  // stored insert/cancel callbacks.
  const [picker, setPicker] = useState<{
    open: boolean;
    max: number;
    insert: (ps: CampaignProduct[]) => void;
    cancel: () => void;
  } | null>(null);

  /** Snapshot options for the commerce blocks. `showPrices` is only passed when
   *  the rail is turning it off — undefined means "as the block was built". */
  function commerceOpts(showPrices?: boolean): CommerceOpts {
    return {
      brandColor: brand?.color && /^#[0-9a-f]{3,8}$/i.test(brand.color) ? brand.color : "#2563eb",
      currency: currency ?? appCurrency(),
      ...(showPrices === undefined ? {} : { showPrices }),
    };
  }

  /** Re-read what the rail shows: the selected block and the page width. */
  function refreshRail(editor: Editor) {
    const cmp = editor.getSelected();
    const own = ownBlockAncestor(cmp);
    const width = editor.getWrapper()?.getAttributes()?.width;
    setBodyWidth(typeof width === "string" && width ? width : DEFAULT_BODY_WIDTH);
    if (!cmp) {
      setSelected(null);
      return;
    }
    if (own?.kind === "books" && bookBlock) {
      setSelected({
        label: "Books for this reader",
        kind: "books",
        columns: own.node.components().length,
        showPrices: booksRef.current.showPrices,
      });
      return;
    }
    if (own?.kind === "products") {
      const remembered = picksRef.current.get(own.node.getId());
      setSelected({
        label: "Products",
        kind: "products",
        columns: own.node.components().length,
        showPrices: remembered?.showPrices ?? null,
      });
      return;
    }
    setSelected({
      label: own?.kind === "footer" ? "Footer" : cmp.getName(),
      kind: own?.kind === "footer" ? "footer" : null,
      columns: 0,
      showPrices: null,
    });
  }

  /** Swap a product section for a freshly generated one and keep the picks, so
   *  the rail's switches stay live on the block they just rebuilt. */
  function replaceProducts(editor: Editor, target: Component, products: CampaignProduct[], showPrices: boolean) {
    const made = target.replaceWith(productGridMjml(products, commerceOpts(showPrices)));
    const section = Array.isArray(made) ? made[0] : made;
    if (!section) return;
    picksRef.current.set(section.getId(), { products, showPrices });
    editor.select(section);
    refreshRail(editor);
  }

  function setBooks(next: { picks: CampaignProduct[]; showPrices: boolean }) {
    booksRef.current = next;
    setBooksState(next);
  }

  /** The books section on the canvas, if the design has one (at most one). */
  function booksSection(editor: Editor): Component | undefined {
    return editor.getWrapper()?.find(`[${KIND_ATTR}="books"]`)[0];
  }

  /** Apply a rail change and rebuild the section from the first 3 picks, so
   *  the canvas always shows what a reader with no orders would get. */
  function rebuildBooks(next: { picks: CampaignProduct[]; showPrices: boolean }) {
    setBooks(next);
    const editor = editorRef.current;
    if (!editor || !next.picks.length) return;
    const target = booksSection(editor);
    if (!target) return;
    const made = target.replaceWith(booksSectionMjml(next.picks, commerceOpts(next.showPrices)));
    const section = Array.isArray(made) ? made[0] : made;
    if (section) {
      lockBooksSection(section);
      editor.select(section);
    }
    refreshRail(editor);
  }

  function moveBook(index: number, dir: -1 | 1) {
    rebuildBooks({ ...booksRef.current, picks: movePick(booksRef.current.picks, index, dir) });
  }

  /** The last pick stays: an empty books block is deleted, not emptied. */
  function removeBook(index: number) {
    const cur = booksRef.current;
    if (cur.picks.length <= 1) return;
    rebuildBooks({ ...cur, picks: cur.picks.filter((_, i) => i !== index) });
  }

  function addBooks() {
    const room = MAX_BOOK_PICKS - booksRef.current.picks.length;
    if (room <= 0) return;
    setPicker({
      open: true,
      max: room,
      insert: (ps) => {
        const cur = booksRef.current;
        const have = new Set(cur.picks.map((p) => p.id));
        const added = ps.filter((p) => !have.has(p.id));
        if (added.length) rebuildBooks({ ...cur, picks: [...cur.picks, ...added].slice(0, MAX_BOOK_PICKS) });
      },
      cancel: () => {},
    });
  }

  function setBooksShowPrices(next: boolean) {
    rebuildBooks({ ...booksRef.current, showPrices: next });
  }

  useEffect(() => {
    let cancelled = false;
    let editor: Editor | null = null;
    (async () => {
      const [{ default: grapesjs }, { default: grapesjsMjml }] = await Promise.all([
        import("grapesjs"),
        import("grapesjs-mjml"),
      ]);
      if (cancelled || !holderRef.current) return;
      editor = grapesjs.init({
        container: holderRef.current,
        height: "100%",
        fromElement: false,
        storageManager: false, // saved via the campaigns API
        // Every manager renders into one of our rails. The block palette is the
        // exception — it is rendered in two groups further down, because the
        // curated eight and the rest are separate lists.
        styleManager: { appendTo: styleRef.current ?? undefined },
        traitManager: { appendTo: traitRef.current ?? undefined },
        layerManager: { appendTo: layerRef.current ?? undefined },
        // MJML gives responsive column-stacking, Outlook ghost tables and
        // bulletproof buttons for free — the compiler emits inbox-safe HTML.
        plugins: [(ed) => grapesjsMjml(ed, { imagePlaceholderSrc: PLACEHOLDER_IMG })],
      });

      // Our own blocks (products, discount, footer) plus the palette relabelling.
      // Product data is snapshotted as plain MJML at insert time from the local
      // catalog — WooCommerce is never called from here.
      registerDesignerBlocks(editor, {
        ...commerceOpts(),
        productBlocks: storeOnRef.current,
        brandName: brand?.name ?? null,
        requestProducts: (max, insert, cancel) => setPicker({ open: true, max, insert, cancel }),
        onProductsInserted: (componentId, products) =>
          picksRef.current.set(componentId, { products, showPrices: true }),
        booksBlock: bookBlock?.enabled ?? false,
        // The new section was built with prices on, like the products grid.
        onBooksInserted: (_componentId, products) => {
          setBooks({ picks: products, showPrices: true });
          const ed = editorRef.current;
          const section = ed ? booksSection(ed) : undefined;
          if (ed && section) {
            lockBooksSection(section);
            ed.select(section);
            refreshRail(ed);
          }
        },
        onSecondBooksBlock: () =>
          toast.error("This email already has a books block. An email can hold one."),
      });

      // The palette, in two groups. Blocks are rendered by GrapesJS itself, so
      // the tiles in our rail are the real draggable ones; anything the curated
      // list does not name falls through to "More blocks", which means a block
      // added by a future plugin version appears there rather than vanishing.
      const primary: Block[] = [];
      for (const { id: blockId } of primaryBlocks(storeOnRef.current)) {
        const block = editor.BlockManager.get(blockId);
        if (block) primary.push(block);
      }
      const promoted = new Set(primary.map((b) => b.getId()));
      const rest = editor.BlockManager.getAll().filter((b: Block) => !promoted.has(b.getId()));
      const primaryEl = editor.BlockManager.render(primary, { external: true });
      if (primaryEl && blocksRef.current) blocksRef.current.replaceChildren(primaryEl);
      const restEl = editor.BlockManager.render(rest, { external: true });
      if (restEl && moreBlocksRef.current) moreBlocksRef.current.replaceChildren(restEl);

      // Personalization: an "Insert field" dropdown in the inline text toolbar
      // that drops a {token} at the caret. It stays even though the left rail
      // lists the same tokens, because this is the only CARET-accurate path —
      // the rail's pills append to the end of the block.
      editor.RichTextEditor.add("merge-field", {
        icon: `<select class="gjs-field roveki-merge-select" style="min-width:118px;max-width:150px">
            <option value="">Insert field…</option>
            ${mergeFieldsFor(storeOnRef.current).map((t) => `<option value="{${t.token}}">${t.label}</option>`).join("")}
          </select>`,
        event: "change",
        result: (rte, action) => {
          const select = action.btn?.querySelector("select") as HTMLSelectElement | null;
          const value = select?.value;
          if (value) (rte as unknown as { insertHTML: (v: string, o?: { select?: boolean }) => void }).insertHTML(value, { select: false });
          if (select) select.value = "";
        },
      });

      // Seed: re-open the saved MJML project, else import a legacy body, else a
      // starter template. Guarded — a stale/corrupt design_doc (e.g. written by a
      // future editor version) must never hang the editor; fall back to a blank
      // starter so the surface is always usable.
      const starter = brand ? starterMjml(brand) : STARTER_MJML;
      try {
        if (doc) {
          editor.loadProjectData(doc as Parameters<Editor["loadProjectData"]>[0]);
        } else if (body.trim()) {
          editor.setComponents(legacyToMjml(body));
        } else {
          editor.setComponents(starter);
        }
      } catch {
        toast.error("Couldn't open the saved design — starting from a blank layout.");
        try {
          editor.setComponents(starter);
        } catch {
          /* nothing more to fall back to */
        }
      }

      // A reopened design's books section is locked again: it is rebuilt from
      // tokens on save, so edits inside it, or a copy of it, would not send.
      const savedBooks = booksSection(editor);
      if (savedBooks) lockBooksSection(savedBooks);

      // Only selection events, not every `update`: the rail would otherwise
      // re-render on each keystroke inside a text block to redraw four rows
      // that did not change.
      const ed = editor;
      ed.on("component:selected", () => refreshRail(ed));
      ed.on("component:deselected", () => refreshRail(ed));
      ed.on("component:remove", () => refreshRail(ed));
      refreshRail(ed);
      editorRef.current = editor;
      setReady(true);
    })();
    return () => {
      cancelled = true;
      editor?.destroy();
      editorRef.current = null;
    };
    // Seeds are stable props — effectively init-once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Resize the canvas. grapesjs-mjml registers Desktop / Tablet / Mobile
   * portrait; its own device panel is hidden, so this control is the only one
   * and the two can't disagree about what the canvas is showing. */
  function switchDevice(next: "desktop" | "mobile") {
    setDevice(next);
    editorRef.current?.setDevice(next === "mobile" ? "Mobile portrait" : "Desktop");
  }

  /** Append a {token} to the selected text block. Coarser than the RTE
   * dropdown by design: a token dropped on an image or a divider has no
   * meaning, so the rail refuses rather than guessing where it should land. */
  function insertField(token: string) {
    const editor = editorRef.current;
    if (!editor) return;
    const cmp = editor.getSelected();
    const type = String(cmp?.get("type") ?? "");
    if (!cmp || !(cmp.get("editable") || type.includes("text") || type.includes("button"))) {
      toast.error("Select a text block on the canvas first, then click a field.");
      return;
    }
    cmp.append(token);
    toast.success(`Added ${token}`);
  }

  /** Re-pick the products in the selected block. The picker is the only source
   * that exists: nothing here resolves products per recipient. */
  function chooseProducts() {
    const editor = editorRef.current;
    if (!editor) return;
    const own = ownBlockAncestor(editor.getSelected());
    if (own?.kind !== "products") return;
    const target = own.node;
    setPicker({
      open: true,
      max: 3,
      insert: (ps) => {
        if (ps.length) replaceProducts(editor, target, ps, picksRef.current.get(target.getId())?.showPrices ?? true);
      },
      cancel: () => {},
    });
  }

  /** Rebuild the selected product block with or without its price lines. Only
   * reachable while we still know what went into it — a snapshot cannot be
   * edited, only re-made. */
  function setShowPrices(next: boolean) {
    const editor = editorRef.current;
    if (!editor) return;
    const own = ownBlockAncestor(editor.getSelected());
    if (own?.kind !== "products") return;
    const remembered = picksRef.current.get(own.node.getId());
    if (!remembered) return;
    replaceProducts(editor, own.node, remembered.products, next);
  }

  /** Compile the MJML design to email-client-safe HTML + inject dark-mode meta.
   * Returns null if the editor isn't ready or the compile produced nothing. */
  function currentHtml(): string | null {
    const editor = editorRef.current;
    if (!editor) return null;
    let html = "";
    try {
      const out = editor.runCommand("mjml-code-to-html") as { html?: string } | string | undefined;
      html = typeof out === "string" ? out : out?.html ?? "";
    } catch {
      html = "";
    }
    if (!html) return null;
    return injectEmailHead(html);
  }

  /**
   * What `body` is saved as. Without a books section it is `currentHtml()`.
   * With one, the section's real books (what the canvas, Preview and a saved
   * template show) are swapped for the same grid built from {book_N_*} tokens,
   * which the send fills per reader.
   */
  function savedHtml(): string | null {
    const editor = editorRef.current;
    if (!editor || bookBlock === undefined) return currentHtml();
    let mjml = "";
    try {
      const out = editor.runCommand("mjml-code") as unknown;
      mjml = typeof out === "string" ? out : "";
    } catch {
      mjml = "";
    }
    if (!mjml || !hasBooksSection(mjml)) return currentHtml();
    let html = "";
    try {
      const out = editor.runCommand("mjml-code-to-html", {
        mjml: swapBooksSection(mjml, booksTokenSectionMjml(commerceOpts(booksRef.current.showPrices))),
      }) as { html?: string } | string | undefined;
      html = typeof out === "string" ? out : out?.html ?? "";
    } catch {
      html = "";
    }
    if (!html) return null;
    return injectEmailHead(html);
  }

  /** The re-editable MJML project JSON for the current canvas. */
  function currentDoc(): unknown {
    return editorRef.current?.getProjectData() ?? null;
  }

  function currentBookPicks(): { productIds: number[]; showPrices: boolean } | null {
    const editor = editorRef.current;
    if (!editor || !booksSection(editor)) return null;
    const { picks, showPrices } = booksRef.current;
    return { productIds: picks.map((p) => p.id), showPrices };
  }

  async function patchBody(html: string, designDoc?: unknown): Promise<boolean> {
    const res = await fetch(savePath, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: html,
        ...(designDoc !== undefined ? { designDoc } : {}),
        // The picks travel with the body that carries their tokens; no books
        // section on the canvas clears them.
        ...(bookBlock !== undefined ? { bookPicks: currentBookPicks() } : {}),
      }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      toast.error(d.error ?? "Couldn't save the design");
      return false;
    }
    // What the send path will read is now non-empty, which is exactly what the
    // wizard's Content gate tests.
    setBodySaved(html.trim().length > 0);
    return true;
  }

  // Compile + resolve merge tags with sample data, then show a device/dark preview.
  function openPreview() {
    const html = currentHtml();
    if (html == null) {
      toast.error("Add some content to preview.");
      return;
    }
    setPreviewHtml(renderTemplate(html, SAMPLE_MERGE_VARS));
    setPreviewOpen(true);
  }

  async function save() {
    const html = savedHtml();
    if (html == null) {
      toast.error("Add some content before saving.");
      return;
    }
    setSaving(true);
    try {
      if (await patchBody(html, currentDoc())) {
        toast.success("Email design saved");
        router.refresh();
      }
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  // Save the current design, then send a test copy to your own inbox — so the
  // test is always exactly what's on screen.
  async function sendTest() {
    const html = savedHtml();
    if (html == null) {
      toast.error("Add some content before sending a test.");
      return;
    }
    setTesting(true);
    try {
      if (!(await patchBody(html, currentDoc()))) return;
      if (!testPath) return;
      const res = await fetch(testPath, { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; to?: string; error?: string };
      if (!res.ok || !d.ok) {
        toast.error(d.error ?? "Couldn't send the test");
        return;
      }
      toast.success(`Test sent to ${d.to ?? "your inbox"}`);
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setTesting(false);
    }
  }

  // Open the app modal (replaces a native window.prompt) prefilled with a name.
  function openTemplateModal() {
    if (currentHtml() == null) return;
    setTplName(name ? `${name} — email` : "Email template");
    setTplOpen(true);
  }

  async function saveAsTemplate() {
    const html = currentHtml();
    if (html == null) return;
    const trimmed = tplName.trim();
    if (!trimmed) {
      toast.error("Give the template a name.");
      return;
    }
    setSavingTpl(true);
    try {
      const res = await fetch("/api/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, channel: "email", subject, body: html, category: "campaign" }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) {
        toast.error(d.error ?? "Couldn't save the template");
        return;
      }
      toast.success("Saved as a reusable template");
      setTplOpen(false);
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSavingTpl(false);
    }
  }

  return (
    <div className="flex h-svh flex-col overflow-hidden">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-background px-4">
        <Link
          href={exitTo}
          className="inline-flex shrink-0 items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeftIcon className="size-4" /> {backLabel ?? "Back"}
        </Link>
        <div className="h-4 w-px shrink-0 bg-border" />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium">{name}</span>
            <Badge variant="secondary" className="shrink-0">
              {subLabel ?? "Email design"}
            </Badge>
          </div>
          {/* The subject is the only thing on this screen that tells you WHICH
              email you are in when two drafts share a name. */}
          {subject ? <div className="truncate text-xs text-muted-foreground">{subject}</div> : null}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Segmented
            value={device}
            options={[
              { value: "desktop", label: "Desktop" },
              { value: "mobile", label: "Mobile" },
            ]}
            onChange={switchDevice}
            disabled={!ready}
            ariaLabel="Canvas width"
          />
          {/* Preview is not the device toggle's big brother: the toggle resizes
              the canvas, while this resolves merge tags and offers the dark
              variant, which is the only place personalization is seen filled in. */}
          <Button variant="outline" size="sm" onClick={openPreview} disabled={!ready}>
            <EyeIcon className="size-4" /> Preview
          </Button>
          {testPath ? (
            <Button variant="outline" size="sm" onClick={sendTest} disabled={!ready || testing || saving}>
              {testing ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SendIcon className="size-4" />}
              Send test
            </Button>
          ) : null}
          {canSaveTemplate ? (
            <Button variant="outline" size="sm" onClick={openTemplateModal} disabled={!ready || savingTpl}>
              {savingTpl ? <LoaderCircleIcon className="size-4 animate-spin" /> : <CopyIcon className="size-4" />}
              Save as template
            </Button>
          ) : null}
          <Button onClick={save} disabled={!ready || saving}>
            {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SaveIcon className="size-4" />}
            Save
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* The rails carry `roveki-gjs` because GrapesJS renders its own markup
            into them and the theme is scoped to that class. They are hidden,
            not unmounted, on narrow screens — the mount points have to exist
            before the editor initialises. */}
        <aside className="roveki-gjs roveki-rail hidden w-[210px] shrink-0 overflow-y-auto border-r bg-card md:block">
          <BlocksRail primaryRef={blocksRef} moreRef={moreBlocksRef} onInsertField={insertField} disabled={!ready} />
        </aside>

        <div className="relative min-h-0 flex-1">
          {!ready ? (
            <div className="absolute inset-0 z-10 grid place-items-center bg-background text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-2">
                <LoaderCircleIcon className="size-4 animate-spin" /> Loading the editor…
              </span>
            </div>
          ) : null}
          <div ref={holderRef} className="roveki-gjs roveki-gjs-mail h-full" />
        </div>

        <aside className="roveki-gjs roveki-rail hidden w-[280px] shrink-0 overflow-y-auto border-l bg-card lg:block">
          <SettingsRail
            selected={selected}
            brand={brand ?? { color: null, logo: null, name: null }}
            width={bodyWidth}
            readiness={contentSaved === undefined ? null : sendReadiness(bodySaved)}
            tab={tab}
            onTabChange={setTab}
            onChooseProducts={chooseProducts}
            onShowPricesChange={setShowPrices}
            books={
              bookBlock
                ? {
                    picks: books.picks,
                    showPrices: books.showPrices,
                    onMove: moveBook,
                    onRemove: removeBook,
                    onAdd: addBooks,
                    onShowPricesChange: setBooksShowPrices,
                  }
                : undefined
            }
            styleRef={styleRef}
            traitRef={traitRef}
            layerRef={layerRef}
          />
        </aside>
      </div>

      <Modal open={tplOpen} onClose={() => { if (!savingTpl) setTplOpen(false); }} size="md" closeOnEscape={!savingTpl}>
        <ModalHeader
          title="Save as email template"
          description="Reuse this design when composing future campaigns."
          onClose={() => setTplOpen(false)}
        />
        <ModalBody>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveAsTemplate();
            }}
            className="space-y-3"
          >
            <div className="space-y-1.5">
              <Label htmlFor="tpl-name">Template name</Label>
              <Input
                id="tpl-name"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="Email template"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" size="sm" onClick={() => setTplOpen(false)} disabled={savingTpl}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={savingTpl || !tplName.trim()}>
                {savingTpl ? <LoaderCircleIcon className="size-4 animate-spin" /> : <CopyIcon className="size-4" />}
                Save template
              </Button>
            </div>
          </form>
        </ModalBody>
      </Modal>

      <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} size="5xl" panelClassName="h-[88vh]">
        <ModalHeader
          title="Preview"
          description="Sample personalization — real values fill in per recipient at send."
          onClose={() => setPreviewOpen(false)}
        >
          <div className="flex items-center gap-1.5">
            <Segmented
              value={previewDevice}
              options={[
                { value: "desktop", label: "Desktop" },
                { value: "mobile", label: "Mobile" },
              ]}
              onChange={setPreviewDevice}
              ariaLabel="Preview width"
            />
            <Segmented
              value={previewDark ? "dark" : "light"}
              options={[
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
              ]}
              onChange={(v) => setPreviewDark(v === "dark")}
              ariaLabel="Preview colour scheme"
            />
          </div>
        </ModalHeader>
        <div className={previewDark ? "flex min-h-0 flex-1 justify-center overflow-auto bg-neutral-900 p-4" : "flex min-h-0 flex-1 justify-center overflow-auto bg-neutral-100 p-4"}>
          <iframe
            title="Email preview"
            sandbox=""
            srcDoc={previewHtml}
            className="h-full rounded border-0 bg-white shadow-sm"
            style={{ width: previewDevice === "mobile" ? 390 : 680 }}
          />
        </div>
      </Modal>

      {/* Product chooser for the Commerce blocks (cancel removes the marker). */}
      <ProductPicker
        open={picker?.open ?? false}
        max={picker?.max ?? 1}
        onClose={() => {
          picker?.cancel();
          setPicker(null);
        }}
        onPick={(ps) => {
          picker?.insert(ps);
          setPicker(null);
        }}
      />
    </div>
  );
}
