"use client";

import { useRef, useState } from "react";
import sanitizeHtml from "sanitize-html";

/**
 * Renders untrusted inbound email HTML in a sandboxed iframe. Two layers of
 * safety: (1) the sandbox has NO `allow-scripts`, so nothing in the email can
 * execute — no inline scripts, no on* handlers, no javascript: URLs; (2) an
 * up-front sanitize pass strips <script>/<iframe>/<object>/<meta> and event
 * attributes anyway. `allow-same-origin` is present ONLY so the parent can read
 * the frame's height for auto-sizing (safe without scripts). Email CSS is
 * contained to the frame, so it can't leak into or break the app layout.
 */
const ALLOWED_TAGS = [
  "p", "br", "hr", "div", "span", "a", "b", "strong", "i", "em", "u", "s", "small", "sub", "sup",
  "ul", "ol", "li", "blockquote", "pre", "code", "h1", "h2", "h3", "h4", "h5", "h6",
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "img", "figure", "figcaption", "center", "font",
];

function clean(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ["href", "name", "target", "rel"],
      img: ["src", "alt", "title", "width", "height"],
      td: ["colspan", "rowspan", "align", "valign", "width", "height", "bgcolor"],
      th: ["colspan", "rowspan", "align", "valign", "width", "height", "bgcolor"],
      table: ["width", "align", "cellpadding", "cellspacing", "border", "bgcolor"],
      font: ["color", "face", "size"],
      "*": ["style"],
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["http", "https", "data", "cid"] },
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer" }),
    },
  });
}

function srcDoc(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>
  html,body{margin:0;padding:0;background:#fff;color:#111827;
    font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
    word-break:break-word;overflow-wrap:anywhere;}
  body{padding:14px 16px;}
  img{max-width:100%;height:auto;}
  table{max-width:100%;}
  a{color:#2563eb;}
  blockquote{margin:0 0 0 .5rem;padding-left:.75rem;border-left:3px solid #e5e7eb;color:#6b7280;}
</style></head><body>${html}</body></html>`;
}

export function EmailHtml({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(220);

  // Runs on iframe load (an event handler — never in an effect body). Reading
  // contentDocument works because the sandbox keeps the srcdoc same-origin.
  const resize = () => {
    const doc = ref.current?.contentDocument;
    if (!doc?.body) return;
    const h = Math.min(Math.max(doc.body.scrollHeight + 2, 60), 1400);
    setHeight(h);
  };

  return (
    <iframe
      ref={ref}
      title="Email preview"
      onLoad={resize}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc(clean(html))}
      className="w-full rounded-md border bg-white"
      style={{ height }}
    />
  );
}
