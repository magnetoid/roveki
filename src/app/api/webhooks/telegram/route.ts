import { NextResponse } from "next/server";
import { z } from "zod";
import { getCredentials } from "@/lib/settings";
import { storeInbound } from "@/lib/messaging/inbound";
import { secretsMatch } from "@/lib/auth/auth";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

interface TgUser {
  id?: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}
interface TgMessage {
  message_id?: number;
  text?: string;
  caption?: string; // media messages carry their text here, not in `text`
  from?: TgUser;
  chat?: { id?: number };
  // Presence-only media markers — a caption-less attachment still ingests with a
  // short placeholder body so staff see the customer reached out (audit E10).
  photo?: unknown[];
  document?: { file_name?: string };
  voice?: unknown;
  video?: unknown;
  audio?: unknown;
  sticker?: { emoji?: string };
  location?: unknown;
  contact?: unknown;
}

/** A short human label for a caption-less media message, so it still lands in the
 * timeline instead of vanishing. Returns null for a message with no media. */
function mediaPlaceholder(m: TgMessage): string | null {
  if (m.photo?.length) return "[photo]";
  if (m.document) return m.document.file_name ? `[file: ${m.document.file_name}]` : "[file]";
  if (m.voice) return "[voice message]";
  if (m.video) return "[video]";
  if (m.audio) return "[audio]";
  if (m.sticker) return m.sticker.emoji ? `[sticker ${m.sticker.emoji}]` : "[sticker]";
  if (m.location) return "[location]";
  if (m.contact) return "[contact card]";
  return null;
}

/** The stored body for an inbound Telegram message: plain text, a media caption,
 * or a placeholder for a caption-less attachment. Null only when there is
 * genuinely nothing to ingest — previously ANY non-text message returned null and
 * was dropped (audit E10). Exported for unit testing. */
export function telegramMessageBody(m: TgMessage | null | undefined): string | null {
  if (!m) return null;
  return m.text ?? m.caption ?? mediaPlaceholder(m);
}

// Pure mirror of the old whole-body cast — the route optional-chains the Telegram
// update; kept as a whole-body custom (do not model Telegram's payload).
const updateSchema = z.custom<{ message?: TgMessage; edited_message?: TgMessage } | null>();

export async function POST(req: Request) {
  const secret = (await getCredentials()).inboundWebhookSecret;
  const key =
    new URL(req.url).searchParams.get("key") ?? req.headers.get("x-telegram-bot-api-secret-token");
  if (!secretsMatch(key, secret)) return NextResponse.json({ error: "unauthorized" }, { status: 403 });

  // A webhook must always answer 2xx or Telegram retries the update and
  // eventually disables the webhook — so malformed JSON maps to null (nothing to
  // ingest → the ok:true tail below), exactly as the old `.catch(() => null)`
  // did, rather than returning parseBody's 400.
  const parsed = await parseBody(req, updateSchema);
  const update = parsed.ok ? parsed.data : null;
  const isEdit = !update?.message && !!update?.edited_message;
  const msg = update?.message ?? update?.edited_message;
  // Accept plain text, a media caption, or (failing both) a placeholder for a
  // caption-less attachment — previously anything without a `text` field was
  // silently dropped, losing photos/files/voice notes customers sent (audit E10).
  const body = telegramMessageBody(msg);
  if (msg && body) {
    const u = msg.from;
    // `from` is a human-readable display name; the stable identifier is the
    // Telegram chat id, which MUST go in `to` — storeInbound matches telegram
    // messages to customers by chat id (to_addr), not by `from`.
    const from = u
      ? `${u.first_name ?? ""} ${u.last_name ?? ""}`.trim() || u.username || String(u.id ?? "")
      : String(msg.chat?.id ?? "");
    // An edited message reuses the original message_id, so a plain externalId would
    // dedup it away — a customer correcting info (or editing to "STOP") would never
    // reach us. Namespace edits by edit_date so each revision ingests as new.
    const editDate = (msg as { edit_date?: number }).edit_date;
    await storeInbound({
      channel: "telegram",
      from,
      to: String(msg.chat?.id ?? ""),
      body,
      // Telegram message_id is only unique PER CHAT (small sequential ints), and
      // the dedup key is (external_id, mailbox_id) with no channel — so a bare
      // message_id collides across chats/channels and silently drops messages.
      // Namespace by channel + chat id to make it globally unique.
      externalId: `tg:${msg.chat?.id ?? ""}:${msg.message_id ?? ""}${isEdit ? `:e${editDate ?? ""}` : ""}`,
    });
  }
  return NextResponse.json({ ok: true });
}
