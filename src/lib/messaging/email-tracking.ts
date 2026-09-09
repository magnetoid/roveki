/**
 * Email engagement tracking — PURE helpers (no DB, no fetch) for:
 *  - HMAC-signed tokens tying an open/click/unsubscribe back to one
 *    campaign_sends row without exposing enumerable ids;
 *  - decorating an outbound campaign email (rewrite links through the click
 *    redirect, append the open pixel, append an unsubscribe footer);
 *  - the RFC 8058 one-click unsubscribe headers (List-Unsubscribe-Post) that
 *    Gmail/Yahoo/Microsoft now require of bulk senders.
 *
 * The key derives from AUTH_SECRET (no extra env var). Click signatures bind
 * the DESTINATION URL as well as the send id, so the redirect can never be
 * repointed — /api/public/e/c is not an open redirect.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export type TokenPurpose = "o" | "c" | "u"; // open | click | unsubscribe
/** What the token id points at: a campaign_sends row ("s", the original and
 * default) or an automation_actions row ("a"). Encoded so the two id spaces
 * can't collide and a token can't be replayed across subsystems. */
export type TokenKind = "s" | "a";

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (s) return s;
  // Mirrors lib/auth.ts: the dev fallback is publicly known — never sign
  // tracking tokens with it where they'd be trusted.
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    throw new Error("AUTH_SECRET is not set — refusing to sign email-tracking tokens in production.");
  }
  return "roveki-dev-secret-change-me";
}

function hmac16(payload: string): string {
  return createHmac("sha256", secret()).update(`email-tracking-v1:${payload}`).digest().subarray(0, 16).toString("base64url");
}

function sigMatches(expected: string, actual: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The HMAC subject. Kind "s" keeps the original `{purpose}:{id}` form so
 * every campaign token already in the wild stays valid; "a" inserts a marker. */
function subject(purpose: TokenPurpose, id: number, kind: TokenKind): string {
  return kind === "a" ? `${purpose}:a:${id}` : `${purpose}:${id}`;
}

/** Resolved token: which row and which id space. */
export interface ParsedToken {
  id: number;
  kind: TokenKind;
}

/** "{id}.{sig}" for campaign sends (kind "s", unchanged) or "a{id}.{sig}" for
 * automation actions (kind "a"). The sig covers the purpose + kind, so a token
 * can't be replayed across purposes or subsystems. */
export function signToken(purpose: TokenPurpose, id: number, kind: TokenKind = "s"): string {
  const body = `${id}.${hmac16(subject(purpose, id, kind))}`;
  return kind === "a" ? `a${body}` : body;
}

/** Token → {id, kind}, or null on any mismatch/garbage. Never throws. */
export function verifyToken(purpose: TokenPurpose, token: string): ParsedToken | null {
  let kind: TokenKind = "s";
  let rest = token;
  if (rest.startsWith("a")) {
    kind = "a";
    rest = rest.slice(1);
  }
  const dot = rest.indexOf(".");
  if (dot <= 0) return null;
  const id = Number(rest.slice(0, dot));
  const sig = rest.slice(dot + 1);
  if (!Number.isInteger(id) || id <= 0 || !sig) return null;
  return sigMatches(hmac16(subject(purpose, id, kind)), sig) ? { id, kind } : null;
}

/** Signature binding a click's destination to its send/action — passed as `s=`. */
export function signClickUrl(id: number, url: string, kind: TokenKind = "s"): string {
  return hmac16(kind === "a" ? `cu:a:${id}:${url}` : `cu:${id}:${url}`);
}

export function verifyClick(token: string, url: string, sig: string): ParsedToken | null {
  const p = verifyToken("c", token);
  if (!p) return null;
  return sigMatches(signClickUrl(p.id, url, p.kind), sig) ? p : null;
}

/** RFC 8058: both headers are required for mailbox providers to show (and
 * automate) native one-click unsubscribe. The POST endpoint must act with no
 * interstitial. */
export function unsubHeaders(base: string, unsubToken: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${base}/api/public/e/u/${unsubToken}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

export function unsubscribePageUrl(base: string, sendId: number, kind: TokenKind = "s"): string {
  return `${base}/unsubscribe/${signToken("u", sendId, kind)}`;
}

/* ------------------------------------------------------------------ */
/* HTML decoration                                                     */
/* ------------------------------------------------------------------ */

/** Minimal entity decode for attribute values (hrefs arrive HTML-encoded —
 * `&` is written `&amp;` by every serializer we feed from). */
function decodeAttr(v: string): string {
  return v
    .replace(/&amp;/gi, "&")
    .replace(/&#38;/g, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Escape a URL for embedding in a double-quoted HTML attribute. */
function encodeAttr(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const TRANSPARENT_GIF_BASE64 = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
/** 1×1 transparent GIF bytes — served by the open-pixel route. */
export function pixelGif(): Buffer {
  return Buffer.from(TRANSPARENT_GIF_BASE64, "base64");
}

export interface DecorateOptions {
  sendId: number;
  /** publicBaseUrl() — empty string disables decoration at the call site. */
  base: string;
  /** "s" = campaign send (default), "a" = automation action. */
  kind?: TokenKind;
}

/** Should this href be left alone? Own tracking/unsubscribe URLs, non-http
 * schemes (mailto:, tel:, #anchors) and template tokens all pass through. */
function skipHref(url: string, base: string): boolean {
  if (!/^https?:\/\//i.test(url)) return true;
  if (url.includes("/api/public/e/")) return true;
  if (url.includes("/unsubscribe/")) return true;
  if (base && url.startsWith(`${base}/unsubscribe`)) return true;
  return false;
}

/** Rewrite `<a href>` targets through the click redirect, append the open
 * pixel and (when absent) an unsubscribe footer. Operates on the two HTML
 * shapes we actually generate (GrapesJS juice-inlined newsletters, TipTap
 * rich text) with a conservative quote-aware regex — an exotic href it
 * doesn't recognize is simply left untracked, never mangled. */
export function decorateEmailHtml(html: string, { sendId, base, kind = "s" }: DecorateOptions): string {
  const clickToken = signToken("c", sendId, kind);

  let out = html.replace(
    /(<a\b[^>]*?\bhref\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
    (match, prefix: string, dq: string | undefined, sq: string | undefined) => {
      const raw = dq ?? sq ?? "";
      const url = decodeAttr(raw);
      if (skipHref(url, base)) return match;
      const tracking = `${base}/api/public/e/c/${clickToken}?u=${encodeURIComponent(url)}&s=${signClickUrl(sendId, url, kind)}`;
      return `${prefix}"${encodeAttr(tracking)}"`;
    },
  );

  const pixel = `<img src="${base}/api/public/e/o/${signToken("o", sendId, kind)}" width="1" height="1" style="display:none" alt="">`;
  const bodyClose = out.search(/<\/body\s*>/i);
  out = bodyClose >= 0 ? out.slice(0, bodyClose) + pixel + out.slice(bodyClose) : out + pixel;

  if (!/\/unsubscribe\/|\/api\/public\/e\/u\//.test(out)) {
    const unsubUrl = unsubscribePageUrl(base, sendId, kind);
    const footer = `<p style="font-size:12px;color:#888888;margin-top:24px;text-align:center"><a href="${encodeAttr(unsubUrl)}" style="color:#888888">Unsubscribe</a></p>`;
    const close = out.search(/<\/body\s*>/i);
    out = close >= 0 ? out.slice(0, close) + footer + out.slice(close) : out + footer;
  }
  return out;
}

/** Plain-text bodies get only an unsubscribe line — no pixel, never flipped to HTML. */
export function decorateEmailText(text: string, { sendId, base, kind = "s" }: DecorateOptions): string {
  if (text.includes("/unsubscribe/")) return text;
  return `${text}\n\nUnsubscribe: ${unsubscribePageUrl(base, sendId, kind)}`;
}

/**
 * The complete outbound treatment for an AUTOMATION email (token kind "a"),
 * shared by the engine's auto-send and the human-approval dispatch in
 * automation/store.ts so the two paths can never diverge (audit G9: approved
 * sends used to ship with no tracking and no List-Unsubscribe header).
 * Empty `base` (bare local dev, no public URL) leaves the body untouched and
 * adds no headers — tracking URLs that can't resolve would break links.
 */
export function decorateAutomationEmail(
  base: string,
  actionId: number,
  body: string,
  isHtml: boolean,
): { body: string; headers?: Record<string, string> } {
  if (!base) return { body };
  return {
    body: isHtml
      ? decorateEmailHtml(body, { sendId: actionId, base, kind: "a" })
      : decorateEmailText(body, { sendId: actionId, base, kind: "a" }),
    headers: unsubHeaders(base, signToken("u", actionId, "a")),
  };
}
