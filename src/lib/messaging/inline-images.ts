/**
 * Rewrite `cid:` image references in email HTML to base64 `data:` URIs using the
 * message's inline attachments. Embedded images (company logos, signature images,
 * many newsletters) are sent as MIME parts referenced by `cid:` — a browser can't
 * resolve those on its own, so in the sandboxed preview they render broken. This
 * inlines them at capture time. Remote http(s) images are left untouched (they
 * already load). Bounded per-image and in total so a heavy email can't bloat the
 * stored HTML / the DB.
 */

/** Structural shape of the bits we use from a mailparser Attachment (avoids a
 * hard type dependency; `content` is a Buffer in practice). */
export interface InlineAttachment {
  content?: Buffer;
  contentType?: string;
  contentId?: string;
  cid?: string;
}

const PER_IMAGE_MAX = 256 * 1024; // 256 KB per inline image
const TOTAL_MAX = 768 * 1024; // 768 KB of inlined images per email

const normCid = (s: string | undefined): string => (s ?? "").replace(/^<|>$/g, "").trim().toLowerCase();

export function inlineCidImages(html: string, attachments: InlineAttachment[] | undefined): string {
  if (!html || !attachments?.length) return html;

  const byCid = new Map<string, InlineAttachment>();
  for (const a of attachments) {
    const cid = normCid(a.cid || a.contentId);
    if (cid && a.content && (a.contentType ?? "").toLowerCase().startsWith("image/")) byCid.set(cid, a);
  }
  if (byCid.size === 0) return html;

  let budget = TOTAL_MAX;
  // Match <img … src="cid:XXX" …> for quoted or unquoted src values.
  return html.replace(/(<img\b[^>]*?\bsrc\s*=\s*)(["']?)cid:([^"'\s>]+)\2/gi, (whole, pre: string, quote: string, rawCid: string) => {
    const a = byCid.get(normCid(rawCid));
    if (!a?.content) return whole;
    const size = a.content.length;
    if (size > PER_IMAGE_MAX || size > budget) return whole; // leave as cid rather than bloat
    budget -= size;
    const q = quote || '"';
    const dataUri = `data:${a.contentType || "image/png"};base64,${a.content.toString("base64")}`;
    return `${pre}${q}${dataUri}${q}`;
  });
}
