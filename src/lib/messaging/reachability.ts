/**
 * WHY A CHANNEL CAN OR CANNOT CARRY THIS MESSAGE — decided once, here.
 *
 * Three composers used to answer this question with inline ternaries, and all
 * three had drifted:
 *  · the new-message dialog treated "has a phone" as "can be reached on
 *    Telegram", which is false — Telegram is addressed by a chat id recovered
 *    from a prior inbound message, so posting a phone number as the `to` made
 *    the provider reject the send with a raw Telegram error;
 *  · the thread composer silently FILTERED unusable channels out of its chip
 *    row instead of explaining them, so a store with no Twilio simply had no SMS
 *    chip and no way to learn why;
 *  · neither knew whether the provider behind a channel was even connected, so
 *    a disconnected mailbox was discovered as a 502 after the email was written.
 *
 * ADR 0011 asks every widget to say what it means; ADR 0016 asks the sentence to
 * be computed from the values rather than authored per screen. So the strings
 * live here, the decision is made once, and the callers render it.
 *
 * Pure and I/O-free (`contactReasonMessage` is a lookup table), so the
 * precedence below is unit-testable without a database.
 *
 * THIS IS A HINT, NEVER A GATE. `POST /api/inbox/send` re-runs `canContact()`
 * for both the staged customer and the typed recipient at send time; consent can
 * change between opening a composer and pressing Send, and only the route is
 * allowed to be authoritative about it.
 */
// From consent-reason, NOT consent: this module is imported by client
// components, and consent.ts reaches @/db -> pg, which cannot be bundled for
// the browser.
import { contactReasonMessage, type ContactReason } from "@/lib/messaging/consent-reason";

export interface ChannelReach {
  ok: boolean;
  /** Why not, in one sentence an operator can act on. Null when `ok`. */
  reason: string | null;
}

export interface ReachabilityInput {
  /** Channels to decide on, usually `OUTBOUND_CHANNELS`. */
  channels: readonly string[];
  /**
   * Whether the provider behind each channel is connected, keyed BY CHANNEL —
   * the same shape the campaign builder already receives as `channelReady`.
   * These are server-only credential reads, so they must be threaded in as a
   * prop rather than fetched from a client composer.
   *
   * `undefined` means "not asked", not "off": a caller that cannot see the
   * credentials must not make the UI claim a provider is disconnected.
   */
  providers: Record<string, boolean | undefined>;
  /** The addresses actually on file for this recipient. */
  addresses: {
    email?: string | null;
    phone?: string | null;
    /** The chat id from their last inbound Telegram message. A phone number is
     *  NOT one — see the module header. */
    telegramChatId?: string | null;
  };
  /** Per-channel consent, from `canContact()`. An absent entry is "not yet
   *  known" and never blocks — silence is not permission, but it is not a
   *  refusal we can put a sentence to either. */
  consent?: Record<string, { ok: boolean; reason?: ContactReason | null } | undefined>;
}

interface ChannelSpec {
  /** Which address on file this channel is delivered to. */
  address: "email" | "phone" | "telegramChatId";
  providerOff: string;
  noAddress: string;
}

const SPECS: Record<string, ChannelSpec> = {
  email: {
    address: "email",
    providerOff: "Email needs a mailbox — connect one in Settings → Connectors",
    noAddress: "No email on file",
  },
  sms: {
    address: "phone",
    providerOff: "SMS needs Twilio — connect it in Settings → Connectors",
    noAddress: "No phone on file",
  },
  whatsapp: {
    address: "phone",
    providerOff: "WhatsApp needs Twilio — connect it in Settings → Connectors",
    noAddress: "No phone on file",
  },
  telegram: {
    address: "telegramChatId",
    providerOff: "Telegram needs a bot token",
    noAddress: "No Telegram chat on record — they have to message us first",
  },
};

/**
 * Resolve every channel to usable, or to the FIRST thing standing in the way.
 *
 * Precedence is deliberate: provider → address → consent. It answers the
 * question the operator would ask next. "No phone on file" is fixable on this
 * screen; "SMS needs Twilio" is not fixable for this contact at all, and saying
 * the fixable thing first would send them to edit a contact that was never the
 * problem. Consent comes last because it is the only reason that is about the
 * customer's wishes rather than our own plumbing — and stating it first would
 * imply we could message them if only they had said yes, when we could not.
 */
export function channelReachability(input: ReachabilityInput): Record<string, ChannelReach> {
  const out: Record<string, ChannelReach> = {};
  for (const c of input.channels) {
    const spec = SPECS[c];
    if (!spec) {
      out[c] = { ok: false, reason: "This channel can’t be sent from here." };
      continue;
    }
    if (input.providers[c] === false) {
      out[c] = { ok: false, reason: spec.providerOff };
      continue;
    }
    if (!input.addresses[spec.address]) {
      out[c] = { ok: false, reason: spec.noAddress };
      continue;
    }
    const consent = input.consent?.[c];
    if (consent && !consent.ok && consent.reason) {
      out[c] = { ok: false, reason: contactReasonMessage(consent.reason) };
      continue;
    }
    out[c] = { ok: true, reason: null };
  }
  return out;
}

/** The first channel in `order` a message can actually go out on, or null when
 *  none can — so a composer never opens pre-set to a dead chip. */
export function firstSendable(
  state: Record<string, ChannelReach>,
  order: readonly string[],
): string | null {
  return order.find((c) => state[c]?.ok) ?? null;
}

/** One line for a recipient nothing can reach: the reasons, de-duplicated in
 *  channel order, so "No email on file · No phone on file" reads once rather
 *  than repeating "No phone on file" for both SMS and WhatsApp. */
export function unreachableSummary(
  state: Record<string, ChannelReach>,
  order: readonly string[],
): string | null {
  if (order.some((c) => state[c]?.ok)) return null;
  const seen: string[] = [];
  for (const c of order) {
    const r = state[c]?.reason;
    if (r && !seen.includes(r)) seen.push(r);
  }
  return seen.length ? seen.join(" · ") : null;
}
