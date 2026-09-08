"use client";

/** Renders stored rich-text (HTML) safely. Sanitizes with sanitize-html before
 * injecting; legacy plain-text bodies fall back to whitespace-preserving text
 * so older notes/messages still display correctly. (sanitize-html works the same
 * server + client and pulls in no jsdom, unlike isomorphic-dompurify.) */
import sanitizeHtml from "sanitize-html";
import { looksLikeHtml } from "@/lib/html";
import { cn } from "@/lib/utils";

export function RichText({ html, className }: { html: string | null | undefined; className?: string }) {
  if (!html) return null;
  if (!looksLikeHtml(html)) {
    return <p className={cn("whitespace-pre-wrap", className)}>{html}</p>;
  }
  const clean = sanitizeHtml(html, {
    allowedTags: ["p", "br", "strong", "b", "em", "i", "s", "u", "ul", "ol", "li", "a", "h1", "h2", "h3", "blockquote", "code", "pre", "hr"],
    allowedAttributes: { a: ["href", "target", "rel"] },
  });
  return <div className={cn("rich-content", className)} dangerouslySetInnerHTML={{ __html: clean }} />;
}
