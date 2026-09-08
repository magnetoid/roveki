/**
 * The one place messaging-channel metadata lives (labels, icons, colors).
 * Everything that renders a channel — the communications hub, the unknown-sender
 * thread page, the contact action feed, the template manager — pulls from here so
 * a channel looks the same everywhere. Icons are plain React components, safe to
 * import from both server and client modules.
 */
import {
  RiMailLine,
  RiMessage2Line,
  RiChat3Line,
  RiChat1Line,
  RiSendPlaneLine,
  RiPhoneLine,
  type RemixiconComponentType,
} from "@/lib/icons/remix-shim";

export interface ChannelMeta {
  label: string;
  Icon: RemixiconComponentType;
  /** Solid background class for avatar/status dots. */
  dot: string;
  /** Text color class for inline icons/labels. */
  accent: string;
  /** Soft pill classes (bg + text) for channel badges. */
  badge: string;
}

export const CHANNEL_META: Record<string, ChannelMeta> = {
  email: {
    label: "Email",
    Icon: RiMailLine,
    dot: "bg-slate-400",
    accent: "text-slate-600 dark:text-slate-300",
    badge: "bg-slate-100 text-slate-700 dark:bg-slate-800/60 dark:text-slate-300",
  },
  sms: {
    label: "SMS",
    Icon: RiMessage2Line,
    dot: "bg-emerald-500",
    accent: "text-emerald-600 dark:text-emerald-400",
    badge: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  },
  whatsapp: {
    label: "WhatsApp",
    Icon: RiChat3Line,
    dot: "bg-green-500",
    accent: "text-green-600 dark:text-green-400",
    badge: "bg-green-100 text-green-700 dark:bg-green-950/60 dark:text-green-300",
  },
  telegram: {
    label: "Telegram",
    Icon: RiSendPlaneLine,
    dot: "bg-sky-500",
    accent: "text-sky-600 dark:text-sky-400",
    badge: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  },
  call: {
    label: "Call",
    Icon: RiPhoneLine,
    dot: "bg-violet-500",
    accent: "text-violet-600 dark:text-violet-400",
    badge: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
  },
  chat: {
    label: "Chat",
    Icon: RiChat1Line,
    dot: "bg-amber-500",
    accent: "text-amber-600 dark:text-amber-400",
    badge: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  },
};

/** Meta for a channel, with a muted fallback for anything unknown. */
export function channelMeta(c: string): ChannelMeta {
  return (
    CHANNEL_META[c] ?? {
      label: c,
      Icon: RiChat1Line,
      dot: "bg-muted-foreground",
      accent: "text-muted-foreground",
      badge: "bg-muted text-muted-foreground",
    }
  );
}

/** Display label for a channel (falls back to the raw id). */
export function channelLabel(c: string): string {
  return CHANNEL_META[c]?.label ?? c;
}

/** Every channel the inbox understands (filter chips, unknown-sender views). */
export const ALL_CHANNELS = ["sms", "whatsapp", "email", "telegram", "chat", "call"] as const;

/** Channels the composer can actually send on. */
export const OUTBOUND_CHANNELS = ["email", "sms", "whatsapp", "telegram"] as const;
