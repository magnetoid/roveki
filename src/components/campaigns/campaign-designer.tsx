"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Editor } from "grapesjs";
import { RiArrowLeftLine, RiEyeLine, RiFileCopyLine, RiLoader4Line, RiSaveLine, RiSendPlaneLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { renderTemplate } from "@/lib/messaging/templates";
import { starterMjml, type EmailBrand } from "@/lib/campaigns/email-theme";
import type { CampaignProduct } from "@/lib/campaigns/commerce-mjml";
import { registerCommerceBlocks } from "./designer/commerce-blocks";
import { ProductPicker } from "./designer/product-picker";
import { cn } from "@/lib/utils";
import "grapesjs/dist/css/grapes.min.css";
import "../../styles/grapesjs-theme.css";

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

/** Personalization tokens the send-time renderer resolves per recipient
 * (buildTemplateVars). Inserted at the caret via the RTE "Insert field" dropdown. */
const MERGE_TAGS: { token: string; label: string }[] = [
  { token: "first_name", label: "First name" },
  { token: "last_name", label: "Last name" },
  { token: "full_name", label: "Full name" },
  { token: "company", label: "Company / clinic" },
  { token: "email", label: "Email" },
  { token: "city", label: "City" },
  { token: "country", label: "Country" },
];

/** Sample values so the preview shows realistic personalization. */
const SAMPLE_VARS: Record<string, string> = {
  name: "Alex",
  first_name: "Alex",
  last_name: "Rivera",
  full_name: "Alex Rivera",
  company: "Rivera Aesthetics",
  clinic: "Rivera Aesthetics",
  email: "alex@example.com",
  city: "London",
  country: "United Kingdom",
  product: "Prodermis Serum",
};

/**
 * Full-screen GrapesJS + MJML email designer for a draft campaign. Rendered on a
 * chrome-free route (AppShell bypasses its sidebar/header for `/campaigns/*​/design`)
 * so it owns the whole viewport: a slim top bar here + the editor below.
 *
 * GrapesJS touches `document` on init, so it's imported and initialised inside an
 * effect (never during SSR). The design is authored in MJML — the compiler emits
 * responsive, Outlook-safe, bulletproof HTML — and saved two ways: `body` gets the
 * compiled HTML that actually sends, `designDoc` gets the GrapesJS project JSON so
 * the design re-opens editable. The send path already mails HTML bodies as HTML.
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
  testUrl,
  subLabel,
  brand,
  currency,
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
  /** POST target for "Send test". Pass null to hide the button (templates have
   * no per-record test send). Defaults to the campaign test endpoint. */
  testUrl?: string | null;
  /** Sub-heading under the name (e.g. "Email template"). */
  subLabel?: string;
  /** Brand accent/logo — seeds the blank-canvas starter only (existing designs
   * are never restyled). */
  brand?: EmailBrand;
  /** ISO currency for the commerce blocks' price lines (default GBP). */
  currency?: string;
}) {
  const savePath = saveUrl ?? `/api/campaigns/${id}`;
  const exitTo = exitHref ?? `/campaigns/${id}`;
  const testPath = testUrl === undefined ? `/api/campaigns/${id}/test` : testUrl;
  const router = useRouter();
  const holderRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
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
  // Product picker for the Commerce blocks — opened by the block-drop hook,
  // resolved back into the canvas via the stored insert/cancel callbacks.
  const [picker, setPicker] = useState<{
    open: boolean;
    multi: boolean;
    insert: (ps: CampaignProduct[]) => void;
    cancel: () => void;
  } | null>(null);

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
        // MJML gives responsive column-stacking, Outlook ghost tables and
        // bulletproof buttons for free — the compiler emits inbox-safe HTML.
        plugins: [(ed) => grapesjsMjml(ed, { imagePlaceholderSrc: PLACEHOLDER_IMG })],
      });

      // Commerce blocks (product card / grid / discount) — product data is
      // snapshotted as plain MJML at insert time from the local catalog.
      registerCommerceBlocks(editor, {
        brandColor: brand?.color && /^#[0-9a-f]{3,8}$/i.test(brand.color) ? brand.color : "#2563eb",
        currency: currency ?? "GBP",
        requestProducts: (multi, insert, cancel) => setPicker({ open: true, multi, insert, cancel }),
      });

      // Personalization: an "Insert field" dropdown in the inline text toolbar
      // that drops a {token} at the caret. Resolved per-recipient at send time
      // (buildTemplateVars) and shown with sample values in the preview.
      editor.RichTextEditor.add("merge-field", {
        icon: `<select class="gjs-field roveki-merge-select" style="min-width:118px;max-width:150px">
            <option value="">Insert field…</option>
            ${MERGE_TAGS.map((t) => `<option value="{${t.token}}">${t.label}</option>`).join("")}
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

  /** The re-editable MJML project JSON for the current canvas. */
  function currentDoc(): unknown {
    return editorRef.current?.getProjectData() ?? null;
  }

  async function patchBody(html: string, designDoc?: unknown): Promise<boolean> {
    const res = await fetch(savePath, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: html, ...(designDoc !== undefined ? { designDoc } : {}) }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      toast.error(d.error ?? "Couldn't save the design");
      return false;
    }
    return true;
  }

  // Compile + resolve merge tags with sample data, then show a device/dark preview.
  function openPreview() {
    const html = currentHtml();
    if (html == null) {
      toast.error("Add some content to preview.");
      return;
    }
    setPreviewHtml(renderTemplate(html, SAMPLE_VARS));
    setPreviewOpen(true);
  }

  async function save() {
    const html = currentHtml();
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
    const html = currentHtml();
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
          className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <RiArrowLeftLine className="size-4" /> Exit
        </Link>
        <div className="mx-1 h-5 w-px bg-border" />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {subLabel ?? "Email designer"}{subject ? ` · ${subject}` : ""}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-xs text-muted-foreground xl:inline">
            Personalize with <code className="rounded bg-muted px-1 py-0.5">{"{first_name}"}</code> — use “Insert field” while editing text
          </span>
          <Button variant="outline" size="sm" onClick={openPreview} disabled={!ready}>
            <RiEyeLine className="size-4" /> Preview
          </Button>
          {testPath ? (
            <Button variant="outline" size="sm" onClick={sendTest} disabled={!ready || testing || saving}>
              {testing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />}
              Send test
            </Button>
          ) : null}
          {canSaveTemplate ? (
            <Button variant="outline" size="sm" onClick={openTemplateModal} disabled={!ready || savingTpl}>
              {savingTpl ? <RiLoader4Line className="size-4 animate-spin" /> : <RiFileCopyLine className="size-4" />}
              Save as template
            </Button>
          ) : null}
          <Button onClick={save} disabled={!ready || saving}>
            {saving ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSaveLine className="size-4" />}
            Save
          </Button>
        </div>
      </header>
      <div className="relative min-h-0 flex-1">
        {!ready ? (
          <div className="absolute inset-0 z-10 grid place-items-center bg-background text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-2">
              <RiLoader4Line className="size-4 animate-spin" /> Loading the editor…
            </span>
          </div>
        ) : null}
        <div ref={holderRef} className="roveki-gjs h-full" />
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
              <label htmlFor="tpl-name" className="text-sm font-medium">
                Template name
              </label>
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
                {savingTpl ? <RiLoader4Line className="size-4 animate-spin" /> : <RiFileCopyLine className="size-4" />}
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
            <div className="flex rounded-lg border p-0.5">
              <button
                type="button"
                onClick={() => setPreviewDevice("desktop")}
                className={cn(
                  "rounded px-2 py-1 text-xs transition-colors",
                  previewDevice === "desktop" ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Desktop
              </button>
              <button
                type="button"
                onClick={() => setPreviewDevice("mobile")}
                className={cn(
                  "rounded px-2 py-1 text-xs transition-colors",
                  previewDevice === "mobile" ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Mobile
              </button>
            </div>
            <div className="flex rounded-lg border p-0.5">
              <button
                type="button"
                onClick={() => setPreviewDark(false)}
                className={cn(
                  "rounded px-2 py-1 text-xs transition-colors",
                  !previewDark ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Light
              </button>
              <button
                type="button"
                onClick={() => setPreviewDark(true)}
                className={cn(
                  "rounded px-2 py-1 text-xs transition-colors",
                  previewDark ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Dark
              </button>
            </div>
          </div>
        </ModalHeader>
        <div className={cn("flex min-h-0 flex-1 justify-center overflow-auto p-4", previewDark ? "bg-neutral-900" : "bg-neutral-100")}>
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
        multi={picker?.multi ?? false}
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
