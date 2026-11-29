import Link from "next/link";
import { RiArrowRightSLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";

/**
 * KPI card: muted label, large value, optional sub line + leading accent.
 * Pass `href` to make the whole card a drill-down link.
 *
 * Typographically this is one cell of `briefing/StatStrip` standing alone —
 * same 12.5px label, same 26px/900 value, same 12px sub — so a page that shows
 * a row of these and a page that shows a strip read as the same design rather
 * than two generations of it. The strip is still the better choice where the
 * numbers describe ONE period: its shared border says so, and separate cards
 * do not.
 *
 * The hover lift is gone, and the accent bar no longer grows on hover. Motion
 * that says "this is clickable" now fires only when the card actually IS
 * clickable — a ground tint on the `href` variant, matching every other
 * interactive surface in the redesign.
 */
export function StatCard({
  label,
  value,
  sub,
  accentClass,
  dotClass,
  className,
  href,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  sub?: React.ReactNode;
  accentClass?: string; // e.g. "before:bg-blue-500" for a left accent bar
  dotClass?: string; // e.g. "bg-amber-500" for a small status dot next to the label
  className?: string;
  href?: string; // when set, the card is a clickable drill-down
}) {
  const cardCls = cn(
    "group/stat relative block overflow-hidden rounded-xl border bg-card p-4 transition-colors",
    href && "hover:bg-accent/40",
    accentClass
      ? cn("before:absolute before:inset-y-0 before:left-0 before:w-1 before:content-['']", accentClass)
      : null,
    className,
  );
  const inner = (
    <>
      <div className="flex items-center gap-1.5 text-12p5 font-medium text-label">
        {dotClass ? <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dotClass)} /> : null}
        {label}
        {href ? (
          <RiArrowRightSLine className="ml-auto size-4 opacity-0 transition-opacity group-hover/stat:opacity-60" />
        ) : null}
      </div>
      <div className="mt-1.5 text-26 leading-none font-semibold tracking-[-0.02em] tabular-nums">{value}</div>
      {sub ? <div className="mt-1.5 text-xs leading-[1.45] text-muted-foreground">{sub}</div> : null}

    </>
  );
  return href ? (
    <Link href={href} className={cardCls}>
      {inner}
    </Link>
  ) : (
    <div className={cardCls}>{inner}</div>
  );
}
