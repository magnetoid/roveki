/**
 * Per-user email signature (§email). A user writes an HTML signature (rich or
 * raw HTML) plus an optional plain-text version in Personal → My email; it is
 * appended to their outgoing emails. Signatures are user-authored HTML that goes
 * out over email (not just rendered through <RichText>), so we sanitize on save
 * with an email-appropriate allowlist — broader than the read renderer (it keeps
 * images/tables/inline styles a real signature needs) but still strips scripts
 * and event handlers.
 */
import sanitizeHtml from "sanitize-html";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users, type User } from "@/db/schema";
import { looksLikeHtml } from "@/lib/html";

const SIG_TAGS = [
  "p", "br", "strong", "b", "em", "i", "s", "u", "span", "div", "a",
  "ul", "ol", "li", "h1", "h2", "h3", "blockquote", "code", "pre", "hr",
  "img", "table", "thead", "tbody", "tr", "td", "th",
];

/** Sanitize a signature's HTML for safe storage + email send (strips script/
 * on*-handlers/javascript: URLs; keeps email-friendly formatting + images incl.
 * data:image). Uses sanitize-html (server-safe, no jsdom) instead of DOMPurify. */
export function sanitizeSignatureHtml(html: string): string {
  return sanitizeHtml(html || "", {
    allowedTags: SIG_TAGS,
    allowedAttributes: {
      a: ["href", "target", "rel"],
      img: ["src", "alt", "width", "height", "style"],
      "*": ["style", "align", "width", "height"],
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    // data: URIs only on <img> — safe (browsers never execute an image data URI).
    allowedSchemesByTag: { img: ["http", "https", "data"] },
  });
}

export async function saveSignature(userId: number, html: string, text: string): Promise<void> {
  const db = await getDb();
  await db
    .update(users)
    .set({
      signatureHtml: html.trim() ? sanitizeSignatureHtml(html) : null,
      signatureText: text.trim() || null,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));
}

/** Append the sender's signature to an outgoing EMAIL body — HTML signature for
 * an HTML body, plain-text signature for a plain body. No-op for non-email
 * channels (SMS/WhatsApp/etc.) or when the user has no matching signature. */
export function appendSignature(
  body: string,
  channel: string,
  user: Pick<User, "signatureHtml" | "signatureText">,
): string {
  if (channel !== "email") return body;
  if (looksLikeHtml(body)) {
    const sig = user.signatureHtml?.trim();
    return sig ? `${body}<br><br>${sig}` : body;
  }
  const sig = user.signatureText?.trim();
  return sig ? `${body}\n\n${sig}` : body;
}
