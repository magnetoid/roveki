/**
 * @-mentions in notes: parse "@Name" tokens out of note text, resolve them to
 * CRM users, and notify the mentioned users through the standard channel —
 * a bell notification plus best-effort staff Web Push (see notify()), which is
 * exactly the "in-app first, push when subscribed" fallback order we want.
 *
 * Parsing is server-side ON PURPOSE: notes are written in two different
 * composers (plain textarea + Lexical rich text), so matching the final text
 * works uniformly without editor-specific mention plugins.
 */
import { listUsers } from "@/lib/auth/users";
import { notifySafe } from "@/lib/messaging/notify";
import { htmlToText, looksLikeHtml } from "@/lib/html";

/** "@First", "@First Last" or "@email.localpart" — up to two words after the @. */
const MENTION_RE = /@([\p{L}\p{N}._'-]+(?:[  ][\p{L}\p{N}._'-]+)?)/gu;

interface MentionUser {
  id: number;
  name: string | null;
  email: string;
  active: boolean;
}

/** Resolve @tokens in `text` to unique user ids. Two-word tokens try the full
 * name first, then fall back to the first word alone. Ambiguous tokens (two
 * users sharing a first name) are skipped rather than guessed. */
export function resolveMentions(text: string, users: MentionUser[]): number[] {
  const active = users.filter((u) => u.active);
  const byKey = new Map<string, number[]>();
  const add = (key: string, id: number) => {
    const k = key.trim().toLowerCase();
    if (!k) return;
    const ids = byKey.get(k) ?? [];
    // The same user often lands on one key twice (first name matching the
    // email local part) — that must not read as "ambiguous".
    if (!ids.includes(id)) byKey.set(k, [...ids, id]);
  };
  for (const u of active) {
    const name = (u.name ?? "").trim();
    if (name) {
      add(name, u.id); // "first last"
      add(name.split(/\s+/)[0], u.id); // "first"
    }
    add(u.email.split("@")[0], u.id); // email local part
  }

  const found = new Set<number>();
  for (const m of text.matchAll(MENTION_RE)) {
    const token = m[1];
    const words = token.split(/[  ]/);
    // Longest candidate first ("@Jane Dawson"), then the single word ("@Jane").
    for (const candidate of words.length > 1 ? [token, words[0]] : [token]) {
      const ids = byKey.get(candidate.trim().toLowerCase());
      if (ids && ids.length === 1) {
        found.add(ids[0]);
        break;
      }
    }
  }
  return [...found];
}

export interface NoteMentionContext {
  authorId: number;
  authorName: string | null;
  /** The note body as saved (may be HTML from the rich editor). */
  body: string;
  /** Where the notification should land the user (entity page or /notes). */
  href: string;
  /** e.g. a contact/deal name — woven into the notification title when known. */
  entityLabel?: string | null;
  /**
   * The customer the note is filed against, when it is filed against one.
   *
   * The notification quotes up to 140 characters of the note back to whoever was
   * mentioned, and notes about a person routinely quote that person. Notes on a
   * CONTACT were covered by accident — their href is `/contacts/<key>`, which
   * notify() can read a key out of — but a note on a deal, a company or an
   * automation links elsewhere and left the quote unreachable by erasure.
   */
  about?: string | null;
}

/** Parse + notify. Never throws (notifySafe); the author is never notified.
 * Returns the mentioned user ids (for auditing). */
export async function notifyNoteMentions(ctx: NoteMentionContext): Promise<number[]> {
  const text = looksLikeHtml(ctx.body) ? htmlToText(ctx.body) : ctx.body;
  if (!text.includes("@")) return [];
  const users = await listUsers();
  const mentioned = resolveMentions(text, users).filter((id) => id !== ctx.authorId);
  if (mentioned.length === 0) return [];
  const who = ctx.authorName?.trim() || "A teammate";
  const where = ctx.entityLabel ? ` on ${ctx.entityLabel}` : "";
  await notifySafe(mentioned, {
    type: "note_mention",
    title: `${who} mentioned you in a note${where}`,
    body: text.replace(/\s+/g, " ").trim().slice(0, 140),
    href: ctx.href,
    about: ctx.about ?? null,
  });
  return mentioned;
}
