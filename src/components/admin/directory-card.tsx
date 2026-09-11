/**
 * One tile in the Super Admin directory: an icon square, a title that can carry
 * a live state suffix, and one line saying what you go there to do.
 *
 * Why this is not a Briefing primitive. `QueueCard` is the only card-shaped
 * thing in `@/components/briefing`, and it is built for an attention queue — a
 * 30px count, a value-at-stake figure and a row of action buttons, none of which
 * a navigation tile has. `Panel` is a section wrapper and does not link. The one
 * thing this shape needs that neither has is a card that changes tone when its
 * destination has something wrong with it: "App health · 2 overdue" is the whole
 * reason the grid is worth rendering rather than listing, and a directory where
 * every tile looks identical tells you nothing you could not read in the sidebar.
 *
 * It lives beside the /admin page rather than in the shared foundation because
 * exactly one screen draws a directory. Server component — a link is a link.
 */
import Link from "next/link";
import { cn } from "@/lib/utils";
import type { RemixiconComponentType } from "@/lib/icons/remix-shim";
import { TONE_TEXT, TONE_TINT, type Tone } from "@/components/briefing/tone";

export function DirectoryCard({
  href,
  icon: Icon,
  title,
  desc,
  status,
  tone = "neutral",
}: {
  href: string;
  icon: RemixiconComponentType;
  title: string;
  /** One lower-case line: what you go there to do. */
  desc: string;
  /** Live state, appended to the title — "2 overdue". Omit when there is none;
   *  an invented badge on every card is a badge on no card. */
  status?: string;
  /** Tints the whole tile. Only ever set alongside a `status` that explains it. */
  tone?: Tone;
}) {
  const tinted = tone !== "neutral";
  return (
    <Link
      href={href}
      className={cn(
        "group flex items-start gap-2.5 rounded-[9px] border p-3 transition-colors",
        tinted ? TONE_TINT[tone] : "bg-card hover:border-primary/40 hover:bg-muted/40",
      )}
    >
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-[7px]",
          tinted ? cn(TONE_TINT[tone], TONE_TEXT[tone], "border-0") : "bg-primary/10 text-primary",
        )}
        aria-hidden
      >
        <Icon className="size-3.5" />
      </span>
      <span className="min-w-0">
        <span className="block text-[12.5px] font-black leading-[1.3] text-foreground">
          {title}
          {status ? <span className={cn("font-black", TONE_TEXT[tone])}> · {status}</span> : null}
        </span>
        <span className="mt-[2px] block text-[11px] leading-[1.4] text-muted-foreground">{desc}</span>
      </span>
    </Link>
  );
}
