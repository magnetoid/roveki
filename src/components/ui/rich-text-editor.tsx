"use client";

/** Reusable rich-text editor built on Lexical, with a compact toolbar.
 * Controlled via `value`/`onChange` as **HTML** — the same contract the app's
 * rich surfaces already rely on (notes, the email composer body, templates,
 * automation bodies, the signature). Plain-text channels strip the HTML with
 * `htmlToText` before sending; rendering is sanitized in <RichText>.
 *
 * `onReady` hands back a small imperative handle (insert text at the caret /
 * focus) rather than the engine itself, so callers stay decoupled from Lexical. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { ListPlugin } from "@lexical/react/LexicalListPlugin";
import { LinkPlugin } from "@lexical/react/LexicalLinkPlugin";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $generateHtmlFromNodes, $generateNodesFromDOM } from "@lexical/html";
import { $createHeadingNode, $createQuoteNode, $isHeadingNode, $isQuoteNode, HeadingNode, QuoteNode } from "@lexical/rich-text";
import {
  $isListNode,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
  ListItemNode,
  ListNode,
  REMOVE_LIST_COMMAND,
} from "@lexical/list";
import { $isLinkNode, LinkNode, TOGGLE_LINK_COMMAND } from "@lexical/link";
import { $setBlocksType } from "@lexical/selection";
import { $getNearestNodeOfType } from "@lexical/utils";
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isRangeSelection,
  FORMAT_TEXT_COMMAND,
  type LexicalEditor,
} from "lexical";
import {
  RiBold,
  RiItalic,
  RiH2,
  RiListUnordered,
  RiListOrdered,
  RiLink,
  RiDoubleQuotesL,
} from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";

/** Imperative handle exposed via `onReady` — decoupled from the editor engine. */
export interface RichTextHandle {
  insertText(text: string): void;
  focus(): void;
}

function tbBtn(active: boolean): string {
  return cn(
    "inline-flex size-7 items-center justify-center rounded transition-colors",
    active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
  );
}

interface ActiveState {
  bold: boolean;
  italic: boolean;
  heading: boolean;
  bullet: boolean;
  ordered: boolean;
  quote: boolean;
  link: boolean;
}

const EMPTY_STATE: ActiveState = {
  bold: false,
  italic: false,
  heading: false,
  bullet: false,
  ordered: false,
  quote: false,
  link: false,
};

function Toolbar() {
  const [editor] = useLexicalComposerContext();
  const [st, setSt] = useState<ActiveState>(EMPTY_STATE);

  const refresh = useCallback(() => {
    const sel = $getSelection();
    if (!$isRangeSelection(sel)) return;
    const anchorNode = sel.anchor.getNode();
    const element =
      anchorNode.getKey() === "root" ? anchorNode : anchorNode.getTopLevelElementOrThrow();
    const listNode = $getNearestNodeOfType(anchorNode, ListNode);
    const listType = listNode && $isListNode(listNode) ? listNode.getListType() : null;
    setSt({
      bold: sel.hasFormat("bold"),
      italic: sel.hasFormat("italic"),
      heading: $isHeadingNode(element) && element.getTag() === "h2",
      quote: $isQuoteNode(element),
      bullet: listType === "bullet",
      ordered: listType === "number",
      link: $isLinkNode(anchorNode) || $isLinkNode(anchorNode.getParent()),
    });
  }, []);

  useEffect(
    () => editor.registerUpdateListener(({ editorState }) => editorState.read(refresh)),
    [editor, refresh],
  );

  const toggleBlock = useCallback(
    (kind: "h2" | "quote") => {
      editor.update(() => {
        const sel = $getSelection();
        if (!$isRangeSelection(sel)) return;
        const anchorEl = sel.anchor.getNode().getTopLevelElementOrThrow();
        const isActive =
          kind === "h2"
            ? $isHeadingNode(anchorEl) && anchorEl.getTag() === "h2"
            : $isQuoteNode(anchorEl);
        $setBlocksType(sel, () =>
          isActive ? $createParagraphNode() : kind === "h2" ? $createHeadingNode("h2") : $createQuoteNode(),
        );
      });
    },
    [editor],
  );

  const toggleList = useCallback(
    (kind: "bullet" | "ordered") => {
      const active = kind === "bullet" ? st.bullet : st.ordered;
      if (active) {
        editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined);
      } else {
        editor.dispatchCommand(
          kind === "bullet" ? INSERT_UNORDERED_LIST_COMMAND : INSERT_ORDERED_LIST_COMMAND,
          undefined,
        );
      }
    },
    [editor, st.bullet, st.ordered],
  );

  const toggleLink = useCallback(() => {
    if (st.link) {
      editor.dispatchCommand(TOGGLE_LINK_COMMAND, null);
      return;
    }
    const url = window.prompt("Link URL (https://…)")?.trim();
    if (url) editor.dispatchCommand(TOGGLE_LINK_COMMAND, url);
  }, [editor, st.link]);

  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b px-1.5 py-1">
      <button type="button" title="Bold" aria-label="Bold" className={tbBtn(st.bold)} onClick={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, "bold")}>
        <RiBold className="size-4" />
      </button>
      <button type="button" title="Italic" aria-label="Italic" className={tbBtn(st.italic)} onClick={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, "italic")}>
        <RiItalic className="size-4" />
      </button>
      <button type="button" title="Heading" aria-label="Heading" className={tbBtn(st.heading)} onClick={() => toggleBlock("h2")}>
        <RiH2 className="size-4" />
      </button>
      <span className="mx-0.5 h-4 w-px bg-border" />
      <button type="button" title="Bullet list" aria-label="Bullet list" className={tbBtn(st.bullet)} onClick={() => toggleList("bullet")}>
        <RiListUnordered className="size-4" />
      </button>
      <button type="button" title="Numbered list" aria-label="Numbered list" className={tbBtn(st.ordered)} onClick={() => toggleList("ordered")}>
        <RiListOrdered className="size-4" />
      </button>
      <button type="button" title="Quote" aria-label="Quote" className={tbBtn(st.quote)} onClick={() => toggleBlock("quote")}>
        <RiDoubleQuotesL className="size-4" />
      </button>
      <span className="mx-0.5 h-4 w-px bg-border" />
      <button type="button" title={st.link ? "Remove link" : "Add link"} aria-label="Link" className={tbBtn(st.link)} onClick={toggleLink}>
        <RiLink className="size-4" />
      </button>
    </div>
  );
}

/** Replace the whole document with `html` (used for the initial load and any
 * external `value` change, e.g. applying a template or an AI draft). */
function importHtml(editor: LexicalEditor, html: string): void {
  editor.update(
    () => {
      const root = $getRoot();
      root.clear();
      const p = $createParagraphNode();
      root.append(p);
      p.select();
      if (html) {
        const dom = new DOMParser().parseFromString(html, "text/html");
        const nodes = $generateNodesFromDOM(editor, dom);
        $insertNodes(nodes);
      }
    },
    { tag: "html-import" },
  );
}

/** Bridges the HTML `value`/`onChange` contract to Lexical's editor state. */
function HtmlValuePlugin({ value, onChange }: { value: string; onChange: (html: string) => void }) {
  const [editor] = useLexicalComposerContext();
  // The last HTML we emitted; a `value` equal to it is our own echo (skip), a
  // different `value` is an external change (re-import). Starts as a sentinel so
  // the very first `value` always imports.
  const lastEmitted = useRef<string>("\u0000init");

  useEffect(() => {
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      importHtml(editor, value || "");
    }
  }, [editor, value]);

  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState, tags }) => {
        if (tags.has("html-import")) return; // our own re-sync — don't echo it back
        editorState.read(() => {
          const root = $getRoot();
          const empty = root.getChildrenSize() <= 1 && root.getTextContent().trim() === "";
          const html = empty ? "" : $generateHtmlFromNodes(editor, null);
          if (html === lastEmitted.current) return;
          lastEmitted.current = html;
          onChange(html);
        });
      }),
    [editor, onChange],
  );

  return null;
}

/** Exposes the imperative handle (insert text at caret / focus) via `onReady`. */
function HandlePlugin({ onReady }: { onReady?: (h: RichTextHandle) => void }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    if (!onReady) return;
    onReady({
      insertText(text: string) {
        editor.update(() => {
          let sel = $getSelection();
          if (!$isRangeSelection(sel)) {
            $getRoot().selectEnd();
            sel = $getSelection();
          }
          if ($isRangeSelection(sel)) sel.insertText(text);
        });
        editor.focus();
      },
      focus() {
        editor.focus();
      },
    });
  }, [editor, onReady]);
  return null;
}

const THEME = {
  text: {
    bold: "font-semibold",
    italic: "italic",
    underline: "underline",
    strikethrough: "line-through",
    code: "rounded bg-muted px-1 font-mono text-[0.85em]",
  },
  link: "text-primary underline",
};

export function RichTextEditor({
  value,
  onChange,
  placeholder,
  className,
  minHeight = "6rem",
  onReady,
  onSubmitShortcut,
}: {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  className?: string;
  minHeight?: string;
  onReady?: (handle: RichTextHandle) => void;
  /**
   * ⌘/Ctrl+Enter inside the editor. OPTIONAL, and the editor behaves exactly as
   * before without it — notes, templates, automation bodies and the signature
   * all use this component and none of them submit anything.
   *
   * It exists because the composers print "⌘⏎ to send" and the shortcut was
   * bound only on the plain `<textarea>`, so on the email path — the default
   * channel for nearly every recipient — the hint was simply false.
   */
  onSubmitShortcut?: () => void;
}) {
  // Defer to the client (Lexical is a client editor) to avoid SSR/hydration
  // mismatch — the same intent as TipTap's `immediatelyRender:false`. This reads
  // false during SSR and true once mounted, without a setState-in-effect.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  if (!mounted) {
    return (
      <div className={cn("rounded-md border bg-background", className)} style={{ minHeight }} aria-hidden />
    );
  }

  return (
    <LexicalComposer
      initialConfig={{
        namespace: "roveki-rte",
        theme: THEME,
        nodes: [HeadingNode, QuoteNode, ListNode, ListItemNode, LinkNode],
        onError: (e: Error) => console.error("[rich-text-editor]", e),
      }}
    >
      <div
        className={cn("rounded-md border bg-background focus-within:ring-1 focus-within:ring-ring", className)}
        // On the wrapper rather than as a Lexical KEY_DOWN command: the handler
        // must not be part of the editor's command stack (a registered command
        // would outlive a re-render and capture a stale callback), and bubbling
        // from the contenteditable reaches here either way.
        onKeyDown={
          onSubmitShortcut
            ? (e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  onSubmitShortcut();
                }
              }
            : undefined
        }
      >
        <Toolbar />
        <div className="relative">
          <RichTextPlugin
            contentEditable={
              <ContentEditable className="rich-content px-3 py-2 focus:outline-none" style={{ minHeight }} />
            }
            placeholder={
              <div className="pointer-events-none absolute left-3 top-2 select-none text-muted-foreground">
                {placeholder ?? "Write…"}
              </div>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
        </div>
        <HistoryPlugin />
        <ListPlugin />
        <LinkPlugin />
        <HtmlValuePlugin value={value} onChange={onChange} />
        <HandlePlugin onReady={onReady} />
      </div>
    </LexicalComposer>
  );
}
