"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Editor } from "grapesjs";
import { ArrowLeftIcon, LoaderCircleIcon, SaveIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LANDING_TEMPLATES, LEAD_FORM_HTML } from "@/lib/landing/templates";
import "grapesjs/dist/css/grapes.min.css";
import "../../styles/grapesjs-theme.css";

/**
 * Full-screen GrapesJS webpage designer for a landing page. Rendered chrome-free
 * (AppShell bypasses its sidebar/header for /landing-pages/*​/design). GrapesJS
 * touches `document` on init, so it's imported + initialised inside an effect.
 * Save writes the GrapesJS project JSON (doc, for re-editing) plus the rendered
 * html + css (what /p/{slug} serves). A "Lead form" block drops the fixed
 * lead-capture markup the public runtime + submit endpoint expect.
 */
export function LandingDesigner({
  id,
  name,
  html,
  css,
  doc,
  isBlank,
}: {
  id: number;
  name: string;
  html: string;
  css: string;
  doc: unknown | null;
  /** No design yet — offer the template picker on open. */
  isBlank: boolean;
}) {
  const router = useRouter();
  const holderRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pickTemplate, setPickTemplate] = useState(isBlank);

  useEffect(() => {
    let cancelled = false;
    let editor: Editor | null = null;
    (async () => {
      const [{ default: grapesjs }, { default: presetWebpage }, { default: pluginForms }] = await Promise.all([
        import("grapesjs"),
        import("grapesjs-preset-webpage"),
        import("grapesjs-plugin-forms"),
      ]);
      if (cancelled || !holderRef.current) return;
      editor = grapesjs.init({
        container: holderRef.current,
        height: "100%",
        fromElement: false,
        storageManager: false, // saved via the landing-pages API
        plugins: [presetWebpage, pluginForms],
        assetManager: {
          // Upload images to file storage (falls back to inline if not configured).
          async uploadFile(e: DragEvent) {
            const target = e.target as HTMLInputElement | null;
            const files = e.dataTransfer?.files ?? target?.files;
            if (!files) return;
            Array.from(files).forEach(async (file) => {
              const fd = new FormData();
              fd.append("file", file);
              try {
                const res = await fetch("/api/landing-pages/assets", { method: "POST", body: fd });
                const d = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
                if (res.ok && d.url) editor?.AssetManager.add(d.url);
                else toast.error(d.error ?? "Image upload failed");
              } catch {
                toast.error("Image upload failed");
              }
            });
          },
        },
      });

      // A reusable "Lead form" block — drops the fixed lead-capture markup.
      editor.BlockManager.add("roveki-lead-form", {
        label: "Lead form",
        category: "Forms",
        content: LEAD_FORM_HTML,
        attributes: { title: "Drop in a lead-capture form" },
      });

      // Seed the canvas: re-edit the saved project, else the saved html/css.
      // Guarded — a stale/corrupt saved project must not hang the editor.
      try {
        if (doc) editor.loadProjectData(doc as Parameters<Editor["loadProjectData"]>[0]);
        else if (html.trim()) {
          editor.setComponents(html);
          if (css.trim()) editor.setStyle(css);
        }
      } catch {
        toast.error("Couldn't open the saved design — starting from a blank canvas.");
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

  function applyTemplate(templateId: string) {
    const t = LANDING_TEMPLATES.find((x) => x.id === templateId);
    const editor = editorRef.current;
    if (!t || !editor) return;
    editor.setComponents(t.html);
    editor.setStyle(t.css);
    setPickTemplate(false);
  }

  async function save() {
    const editor = editorRef.current;
    if (!editor) return;
    const html = editor.getHtml();
    const css = editor.getCss();
    // Guard against silent data loss: if the saved design failed to load (stale/
    // corrupt doc → blank canvas) or the user emptied it, do NOT overwrite the
    // live page with empty markup. Require some real content — text OR a
    // structural element (form/image/link/…).
    const hasText = html.replace(/<[^>]+>/g, "").trim().length > 0;
    const hasElement = /<(img|form|a|button|hr|video|iframe|table|ul|ol|section)\b/i.test(html);
    if (!hasText && !hasElement) {
      toast.error("The canvas looks empty — not saving, so the current page isn't overwritten.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/landing-pages/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doc: editor.getProjectData(), html, css }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(d.error ?? "Couldn't save the page");
        return;
      }
      toast.success("Page saved");
      router.refresh();
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex h-svh flex-col overflow-hidden">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-background px-4">
        <Link href={`/landing-pages/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeftIcon className="size-4" /> Exit
        </Link>
        <div className="mx-1 h-5 w-px bg-border" />
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{name}</div>
          <div className="truncate text-xs text-muted-foreground">Landing-page designer</div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setPickTemplate(true)} disabled={!ready}>
            Templates
          </Button>
          <Button onClick={save} disabled={!ready || saving}>
            {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SaveIcon className="size-4" />}
            Save
          </Button>
        </div>
      </header>
      <div className="relative min-h-0 flex-1">
        {!ready ? (
          <div className="absolute inset-0 z-10 grid place-items-center bg-background text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-2">
              <LoaderCircleIcon className="size-4 animate-spin" /> Loading the editor…
            </span>
          </div>
        ) : null}
        <div ref={holderRef} className="roveki-gjs h-full" />

        {pickTemplate ? (
          <div className="absolute inset-0 z-20 grid place-items-center bg-background/80 p-6 backdrop-blur-sm">
            <div className="w-full max-w-2xl rounded-xl border bg-card p-5 shadow-lg">
              <div className="mb-1 text-base font-semibold">Start from a template</div>
              <p className="mb-4 text-sm text-muted-foreground">Pick a layout to begin — you can change everything. Or start from a blank canvas.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                {LANDING_TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => applyTemplate(t.id)}
                    className="rounded-xl border bg-background p-3 text-left outline-none transition-colors hover:border-primary hover:bg-primary/5 focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <div className="font-medium">{t.name}</div>
                    <div className="mt-1 text-xs text-muted-foreground">{t.description}</div>
                  </button>
                ))}
              </div>
              <div className="mt-4 flex justify-end">
                <Button variant="ghost" size="sm" onClick={() => setPickTemplate(false)}>
                  Start blank
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
