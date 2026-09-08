/** Tiny HTML helpers for the rich-text (TipTap) surfaces.
 * PURE and dependency-free — safe to import on the server (e.g. when building
 * timeline previews or downgrading a rich body for a plain-text channel) and on
 * the client. Sanitization for *rendering* lives in the `RichText` component. */

/** Heuristic: does this string contain HTML markup (vs. legacy plain text)? */
export function looksLikeHtml(s: string | null | undefined): boolean {
  return !!s && /<\/?[a-z][\s\S]*>/i.test(s);
}

/** Escape the HTML-significant characters in a plain string for safe interpolation
 * into markup (e.g. building an email body). Not a sanitizer for untrusted HTML. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** Wrap plain text in minimal paragraph/line-break HTML so it keeps its shape
 * when loaded into the rich-text editor (e.g. an AI draft or a legacy plain
 * template shown in the email composer). Escapes HTML-significant characters. */
export function textToHtml(input: string | null | undefined): string {
  if (!input) return "";
  if (looksLikeHtml(input)) return input;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return input
    .split(/\n{2,}/)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** Convert editor HTML to readable plain text — used when sending to plain-text
 * channels (SMS/WhatsApp/push) and for short timeline/list previews. Legacy
 * plain-text input is returned unchanged. */
export function htmlToText(input: string | null | undefined): string {
  if (!input) return "";
  let s = String(input);
  if (!looksLikeHtml(s)) return s;
  s = s
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\s*\/(p|div|h[1-6])\s*>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "• ")
    .replace(/<\s*\/li\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  s = s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
  return s.replace(/\n{3,}/g, "\n\n").trim();
}

/** Split an email body into its NEW content and any quoted reply history, so a
 * conversation view can collapse the quoted chain. Heuristic — matches the common
 * Gmail/Outlook HTML boundaries and, for plain-text bodies, "> " / "On … wrote:"
 * markers; earliest boundary wins. Returns quoted=null when none is found. Either
 * half may be unbalanced HTML — the renderer (RichText → sanitize-html) re-balances. */
export function splitQuotedEmail(input: string | null | undefined): { main: string; quoted: string | null } {
  const s = String(input ?? "");
  if (!s) return { main: s, quoted: null };
  const markers: RegExp[] = [
    /<blockquote/i,
    /<div[^>]*class="[^"]*gmail_quote/i,
    /<div[^>]*(?:id|class)="[^"]*(?:divRplyFwdMsg|OutlookMessageHeader|mail-editor-reference-message-container)/i,
    /On\s.{0,200}?\swrote:/i,
    /-{3,}\s*Original Message\s*-{3,}/i,
  ];
  if (!looksLikeHtml(s)) markers.push(/\n\s*>{1,}/); // plain-text quote lines
  let idx = -1;
  for (const re of markers) {
    const m = s.match(re);
    if (m && m.index != null && (idx === -1 || m.index < idx)) idx = m.index;
  }
  if (idx <= 0) return { main: s, quoted: null };
  return { main: s.slice(0, idx).trimEnd(), quoted: s.slice(idx) };
}
